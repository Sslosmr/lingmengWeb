import { computed, shallowReactive } from "vue";
import type { AssetDto, AssetUploadState } from "@toonflow/nodes-scaffold/nodePersistence";
import { DatabaseError, type CanvasState } from "./databaseApi";

type Upload = { requestId: string; nodeId: string; outputKey: string; file: File; baseAssetId: string | null; asset?: AssetDto };

export async function uploadProjectAsset(projectId: string, requestId: string, file: File, signal: AbortSignal): Promise<AssetDto> {
  const body = new FormData();
  body.append("requestId", requestId);
  body.append("file", file);
  const response = await fetch(`/api/v2/projects/${projectId}/assets`, {
    method: "POST", headers: { "x-toonflow-workspace": "1" }, body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  });
  const result = await response.json();
  if (!response.ok || result.code !== 200) throw new DatabaseError(response.status, result.data ?? {}, result.message || "素材上传失败");
  signal.throwIfAborted();
  return result.data.asset;
}

export function createDatabaseAssets(
  projectId: string, readState: () => CanvasState,
  bindAsset: (nodeId: string, outputKey: string, assetId: string) => Promise<void>, signal: AbortSignal,
) {
  const pending = shallowReactive(new Map<string, Upload>());
  const running = shallowReactive(new Map<string, Promise<void>>());
  const states = shallowReactive(new Map<string, AssetUploadState>());
  const subscribers = new Map<string, Set<(state: AssetUploadState) => void>>();
  const dirty = computed(() => pending.size > 0 || running.size > 0);
  const orphanUploads = computed(() => [...pending.values()]
    .filter(upload => !readState().nodes.some(node => node.id === upload.nodeId)
      && ["unknown", "ready"].includes(states.get(upload.nodeId)?.status ?? ""))
    .map(upload => ({ nodeId: upload.nodeId, ...states.get(upload.nodeId) })));

  function currentAsset(nodeId: string, outputKey: string) {
    return readState().outputs?.find(output => output.nodeId === nodeId && output.outputKey === outputKey)?.assetId ?? null;
  }
  function publish(nodeId: string, status: AssetUploadState["status"], error = "") {
    const state = { status, error };
    states.set(nodeId, state);
    for (const receive of subscribers.get(nodeId) ?? []) receive({ ...state });
  }
  function receive(asset: AssetDto, requestId: string) {
    if (asset.projectId !== projectId || !["image", "video", "audio"].includes(asset.mediaType)) throw new Error("资源事件不属于当前项目或类型无效");
    for (const upload of pending.values()) {
      if (upload.requestId !== requestId) continue;
      if (asset.mediaType !== upload.outputKey) throw new Error("上传资源与输出端口类型不匹配");
      upload.asset = asset;
      if (!running.has(upload.nodeId)) publish(upload.nodeId, "ready", "素材已上传，尚未绑定节点");
    }
  }
  async function send(upload: Upload) {
    try {
      receive(await uploadProjectAsset(projectId, upload.requestId, upload.file, signal), upload.requestId);
    } catch (cause) {
      if (signal.aborted) throw cause;
      // SSE 可能比丢失的 HTTP 回执先确认上传，此时继续使用同一个资源。
      if (upload.asset) return;
      if (cause instanceof DatabaseError && cause.status < 500) pending.delete(upload.nodeId);
      throw cause;
    }
  }
  function run(upload: Upload) {
    const existing = running.get(upload.nodeId);
    if (existing) return existing;
    const task = (async () => {
      publish(upload.nodeId, upload.asset ? "binding" : "uploading");
      if (!upload.asset) await send(upload);
      signal.throwIfAborted();
      if (!readState().nodes.some(node => node.id === upload.nodeId)) {
        pending.delete(upload.nodeId);
        publish(upload.nodeId, "idle", "节点已删除，上传资源已保留");
        return;
      }
      if (currentAsset(upload.nodeId, upload.outputKey) !== upload.baseAssetId) {
        throw new Error("上传期间节点素材已更新；上传资源已保留，确认后可重新绑定");
      }
      publish(upload.nodeId, "binding");
      await bindAsset(upload.nodeId, upload.outputKey, upload.asset!.id);
      pending.delete(upload.nodeId);
      publish(upload.nodeId, "idle");
    })().catch(cause => {
      if (!signal.aborted) {
        const status = !pending.has(upload.nodeId) ? "idle" : upload.asset ? "ready" : "unknown";
        publish(upload.nodeId, status, cause instanceof Error ? cause.message : "素材保存失败");
      }
      throw cause;
    }).finally(() => running.delete(upload.nodeId));
    running.set(upload.nodeId, task);
    return task;
  }
  signal.addEventListener("abort", () => { subscribers.clear(); pending.clear(); states.clear(); }, { once: true });
  return {
    dirty, receive, orphanUploads,
    hasPending: (nodeId: string) => pending.has(nodeId),
    uploadAsset(nodeId: string, outputKey: string, file: File) {
      signal.throwIfAborted();
      if (pending.has(nodeId)) return Promise.reject(new Error("请先核实或绑定原上传资源"));
      if (!readState().nodes.some(node => node.id === nodeId)) return Promise.reject(new Error("节点已删除"));
      const upload: Upload = { requestId: crypto.randomUUID(), nodeId, outputKey, file, baseAssetId: currentAsset(nodeId, outputKey) };
      pending.set(nodeId, upload);
      return run(upload);
    },
    retryAssetUpload(nodeId: string) {
      signal.throwIfAborted();
      const upload = pending.get(nodeId);
      if (!upload) return Promise.reject(new Error("没有待处理的上传"));
      if (running.has(nodeId)) return running.get(nodeId)!;
      // 上传已确认后，用户点击“重新绑定”代表基于当前输出再次提交；不重新上传。
      if (upload.asset) upload.baseAssetId = currentAsset(nodeId, upload.outputKey);
      return run(upload);
    },
    discardAssetUpload(nodeId: string) {
      const upload = pending.get(nodeId);
      if (!upload) return;
      if (running.has(nodeId) || !upload.asset) throw new Error("先核实原上传，才能保留当前素材");
      pending.delete(nodeId);
      publish(nodeId, "idle");
    },
    subscribeAssetUpload(nodeId: string, receiveState: (state: AssetUploadState) => void) {
      let listeners = subscribers.get(nodeId);
      if (!listeners) subscribers.set(nodeId, listeners = new Set());
      listeners.add(receiveState);
      receiveState({ ...states.get(nodeId) ?? { status: "idle", error: "" } });
      return () => { listeners!.delete(receiveState); if (!listeners!.size) subscribers.delete(nodeId); };
    },
    async flush() {
      await Promise.all([...running.values()]);
      if (pending.size) throw new Error("存在待核实或尚未绑定的上传，请先在对应素材节点中处理");
    },
  };
}
