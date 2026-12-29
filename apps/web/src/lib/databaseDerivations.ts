import { computed, shallowReactive } from "vue";
import type { AssetDto, DerivationSource, DerivedImageTarget, ImageDerivationHost, ImageDerivationState } from "@toonflow/nodes-scaffold/nodePersistence";
import { cloneDatabaseValue, DatabaseError, type CanvasState, type CommandChange } from "./databaseApi";
import { uploadProjectAsset } from "./databaseAssets";

type ImageSlot = DerivedImageTarget & {
  nodeId: string; edgeId?: string; requestId: string; asset?: AssetDto; file?: File;
  waiter?: ReturnType<typeof Promise.withResolvers<void>>; task?: Promise<void>;
};
type Derivation = { id: string; source: DerivationSource; images: ImageSlot[]; mediaType: "image" | "video"; status: ImageDerivationState["status"]; error: string; commitTask?: Promise<void> };

export function createDatabaseDerivations(
  projectId: string, readState: () => CanvasState, command: (changes: CommandChange[]) => Promise<void>,
  retryCommand: () => Promise<void>, readCommandState: () => string, signal: AbortSignal,
) {
  const operations = new Map<string, Derivation>();
  const states = shallowReactive(new Map<string, ImageDerivationState>());
  const subscribers = new Map<string, Set<(state: ImageDerivationState) => void>>();
  const dirty = computed(() => states.size > 0);

  function get(id: string) {
    signal.throwIfAborted();
    const operation = operations.get(id);
    if (!operation) throw new Error("派生操作已结束");
    return operation;
  }
  function requireSource(source: DerivationSource) {
    const state = readState();
    const node = state.nodes.find(node => node.id === source.nodeId);
    if ("configRevision" in source) {
      if (node?.type !== "remote-director3dNode" || node.configRevision !== source.configRevision) throw new Error("3D 场景已更新或删除，请重新导出");
      return;
    }
    const output = state.outputs?.find(output => output.nodeId === source.nodeId && output.outputKey === source.outputKey);
    if (!node || output?.assetId !== source.assetId) throw new Error("来源素材已变化，请重新进行派生操作");
  }
  function publish(operation: Derivation) {
    const busy = !!operation.commitTask || operation.images.some(image => !!image.task);
    const unknown = operation.status === "uploadUnknown" || operation.status === "commitUnknown";
    const state: ImageDerivationState = {
      id: operation.id, sourceNodeId: operation.source.nodeId,
      label: readState().nodes.find(node => node.id === operation.source.nodeId)?.label ?? "已删除的节点",
      completed: operation.images.filter(image => !!image.asset).length, total: operation.images.length,
      status: operation.status, error: operation.error, mediaType: operation.mediaType,
      canRetry: unknown || !busy && operation.images.every(image => !!image.asset) && operation.status !== "succeeded",
      canDiscard: !busy && !unknown && !operation.images.some(image => image.waiter && !image.asset),
    };
    states.set(operation.id, state);
    for (const receive of subscribers.get(operation.id) ?? []) receive({ ...state });
  }
  function receive(asset: AssetDto, requestId: string) {
    if (asset.projectId !== projectId) return;
    for (const operation of operations.values()) {
      if (asset.mediaType !== operation.mediaType) continue;
      const image = operation.images.find(image => image.requestId === requestId);
      if (!image || image.asset) continue;
      image.asset = asset;
      image.file = undefined;
      image.waiter?.resolve();
      operation.status = operation.images.every(image => !!image.asset) ? "ready" : "preparing";
      operation.error = "";
      publish(operation);
    }
  }
  function send(operation: Derivation, image: ImageSlot) {
    if (image.task) return image.task;
    operation.status = "uploading";
    operation.error = "";
    image.task = (async () => {
      try {
        const asset = await uploadProjectAsset(projectId, image.requestId, image.file!, signal);
        if (asset.projectId !== projectId || asset.mediaType !== operation.mediaType) throw new Error("上传回执的项目或素材类型无效");
        receive(asset, image.requestId);
      }
      catch (cause) {
        if (signal.aborted || image.asset) return;
        operation.error = cause instanceof Error ? cause.message : "派生素材上传失败";
        if (cause instanceof DatabaseError && cause.status < 500) {
          operation.status = "failed";
          image.waiter?.reject(cause);
          image.waiter = undefined;
          image.file = undefined;
        } else operation.status = "uploadUnknown";
      }
    })().finally(() => { image.task = undefined; if (!signal.aborted) publish(operation); });
    publish(operation);
    return image.task;
  }
  function commit(id: string): Promise<void> {
    const operation = get(id);
    if (operation.commitTask) return operation.commitTask;
    if (!operation.images.every(image => !!image.asset)) return Promise.reject(new Error("请先完成全部派生素材的上传"));
    try { requireSource(operation.source); }
    catch (cause) { operation.error = (cause as Error).message; operation.status = "conflict"; publish(operation); return Promise.reject(cause); }
    operation.status = "committing";
    operation.error = "";
    const source = operation.source;
    const outputs = operation.images.map(image => ({ nodeId: image.nodeId, label: image.label, position: image.position,
      assetId: image.asset!.id, ...(image.edgeId ? { edgeId: image.edgeId } : {}) }));
    const change: CommandChange = operation.mediaType === "video" && "configRevision" in source
      ? { type: "sceneVideoAdded", source, video: outputs[0]! }
      : { type: "derivedImagesAdded", source, images: outputs };
    operation.commitTask = command([change])
      .then(() => {
        operation.status = "succeeded";
        publish(operation);
        operations.delete(id);
        states.delete(id);
      }).catch(cause => {
        operation.status = "conflict";
        operation.error = cause instanceof Error ? cause.message : "派生节点保存失败";
        throw cause;
      }).finally(() => { operation.commitTask = undefined; if (!signal.aborted && operations.has(id)) publish(operation); });
    publish(operation);
    return operation.commitTask;
  }
  const host: ImageDerivationHost = {
    begin(source, images, mediaType = "image") {
      signal.throwIfAborted();
      requireSource(source);
      if (!images.length || images.length > 100) throw new Error("每次派生须创建 1～100 张图片");
      if (mediaType === "video" && (!("configRevision" in source) || images.length !== 1 || images[0]?.linkSource)) throw new Error("一次只能导出一个 3D 视频节点");
      if ([...operations.values()].some(operation => operation.source.nodeId === source.nodeId)) throw new Error("请先处理此节点的派生操作");
      const operation: Derivation = { id: crypto.randomUUID(), source: { ...source }, mediaType, status: "preparing", error: "",
        images: images.map(image => ({ ...cloneDatabaseValue(image), nodeId: crypto.randomUUID(), requestId: crypto.randomUUID(),
          ...(image.linkSource ? { edgeId: crypto.randomUUID() } : {}) })) };
      operations.set(operation.id, operation);
      publish(operation);
      return operation.id;
    },
    upload(id, index, file) {
      const operation = get(id);
      const image = operation.images[index];
      if (!image || !Number.isInteger(index)) return Promise.reject(new Error("派生素材序号无效"));
      if (image.asset) return Promise.resolve();
      if (image.waiter) return image.waiter.promise;
      const video = operation.mediaType === "video";
      if (file.type !== (video ? "video/mp4" : "image/png") || !file.size || file.size > (video ? 104857600 : 52428800)) {
        return Promise.reject(new Error(video ? "导出视频须为非空且不超过 100 MiB 的 MP4" : "派生图片须为非空且不超过 50 MiB 的 PNG"));
      }
      image.file = file;
      image.waiter = Promise.withResolvers<void>();
      void send(operation, image);
      return image.waiter.promise;
    },
    commit,
    async retry(id) {
      const operation = get(id);
      const pending = operation.images.find(image => image.waiter && !image.asset);
      if (pending) { await send(operation, pending); return; }
      if (readCommandState() === "unknown") { await retryCommand(); return; }
      if (operation.commitTask) return;
      if (readCommandState() === "rejected") throw new Error("请先在画布冲突提示中放弃已拒绝的结构命令，再重新提交派生结果");
      await commit(id);
    },
    discard(id) {
      const operation = get(id);
      if (!states.get(id)?.canDiscard) throw new Error("请先核实仍在处理的原请求");
      operation.images.forEach(image => { image.waiter?.reject(new Error("派生操作已放弃")); });
      operations.delete(id);
      states.delete(id);
      subscribers.delete(id);
    },
    subscribe(id, receiveState) {
      get(id);
      let listeners = subscribers.get(id);
      if (!listeners) subscribers.set(id, listeners = new Set());
      listeners.add(receiveState);
      receiveState({ ...states.get(id)! });
      return () => { listeners!.delete(receiveState); if (!listeners!.size) subscribers.delete(id); };
    },
  };
  signal.addEventListener("abort", () => {
    for (const operation of operations.values()) for (const image of operation.images) image.waiter?.reject(new Error("项目已关闭"));
    operations.clear(); states.clear(); subscribers.clear();
  }, { once: true });
  return { host, dirty, states, receive,
    commandStateChanged(state: string) {
      for (const operation of operations.values()) if (operation.commitTask) {
        operation.status = state === "unknown" ? "commitUnknown" : "committing";
        publish(operation);
      }
    },
    async flush() {
      await Promise.all([...operations.values()].flatMap(operation => operation.images.flatMap(image => image.task ? [image.task] : [])));
      if (operations.size) throw new Error("存在未完成的媒体派生，请先核实、保存或放弃");
    },
  };
}
