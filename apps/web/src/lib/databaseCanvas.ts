import { computed, ref, shallowReactive, shallowRef, watch } from "vue";
import { isEqual } from "lodash-es";
import type { DocumentDto, NodePersistence } from "@toonflow/nodes-scaffold/nodePersistence";
import type { NodeMediaValue, NodeOutputs } from "@toonflow/nodes-scaffold/values";
import { cloneDatabaseValue, databaseRequest, DatabaseError, writableConfig, type CanvasCommit, type CanvasState, type CommandChange, type NodeDto } from "./databaseApi";
import { createDatabaseGeneration } from "./databaseGeneration";
import { createDatabaseAssets, uploadProjectAsset } from "./databaseAssets";
import { createDatabaseDerivations } from "./databaseDerivations";

type DraftKind = "document" | "config" | "position" | "label" | "output";
type Waiter = { version: number; resolve(value: unknown): void; reject(error: Error): void };
type Draft = { key: string; kind: DraftKind; nodeId: string; value: unknown; baseValue: unknown; baseRevision: number; version: number; waiters: Waiter[] };
type Operation = { changes: CommandChange[]; resolve(): void; reject(error: Error): void };
type Frozen = { commandId: string; path: string; method: string; body: unknown; drafts: { key: string; version: number }[]; operation?: Operation };
const same = isEqual;

export function createDatabaseCanvas(projectId: string, initial: CanvasState, signal: AbortSignal) {
  const confirmed = shallowRef<CanvasState>(cloneDatabaseValue(initial));
  const drafts = shallowReactive(new Map<string, Draft>());
  const conflict = ref("");
  const requestState = ref<"idle" | "sending" | "unknown" | "rejected">("idle");
  const error = ref("");
  const frozen = shallowRef<Frozen>();
  const queue = shallowReactive<(string | Operation)[]>([]);
  const outputSubscribers = new Map<string, Set<(outputs: NodeOutputs) => void>>();
  const publishedOutputs = new Map<string, NodeOutputs>();
  const canvasId = initial.canvas.id;
  let editVersion = 0;
  let sending: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dirty = computed(() => drafts.size > 0 || queue.length > 0 || !!frozen.value || generations.dirty.value || uploads.dirty.value || derivations.dirty.value);
  const pendingCommand = computed(() => frozen.value ? cloneDatabaseValue({ commandId: frozen.value.commandId,
    path: frozen.value.path, method: frozen.value.method, body: frozen.value.body }) : null);

  function node(nodeId: string) { return confirmed.value.nodes.find(item => item.id === nodeId); }
  function document(nodeId: string) { return confirmed.value.documents.find(item => item.nodeId === nodeId); }
  function base(kind: DraftKind, nodeId: string) {
    const item = node(nodeId);
    if (!item) return undefined;
    if (kind === "document") return document(nodeId)?.content;
    if (kind === "config") return writableConfig(item.config);
    if (kind === "output") {
      const outputKey = ["remote-videoNode", "remote-videoGenerationNode"].includes(item.type) ? "video"
        : ["remote-audioNode", "remote-audioGenerationNode"].includes(item.type) ? "audio" : "image";
      return { outputKey, assetId: confirmed.value.outputs?.find(output => output.nodeId === nodeId && output.outputKey === outputKey)?.assetId ?? null };
    }
    return item[kind];
  }
  function version(kind: DraftKind, nodeId: string) {
    return kind === "document" ? document(nodeId)?.revision ?? 0 : kind === "config" ? node(nodeId)?.configRevision ?? 0 : confirmed.value.canvas.revision;
  }
  function outputs(nodeId: string): NodeOutputs {
    const content = document(nodeId)?.content;
    if (content !== undefined) return { text: { dataType: "STRING", value: content } };
    const media = confirmed.value.outputs?.find(output => output.nodeId === nodeId && output.dataType !== "text");
    if (!media?.assetId || !media.mimeType) return {};
    const value: NodeMediaValue = { url: media.assetId, assetId: media.assetId, mimeType: media.mimeType };
    // JSON 克隆会省略 undefined 属性；无来源任务时直接省略，避免无关保存被误判为输出变化。
    if (media.sourceJobId) value.sourceJobId = media.sourceJobId;
    if (media.dataType === "video") return { video: { dataType: "VIDEO", value } };
    if (media.dataType === "audio") return { audio: { dataType: "AUDIO", value } };
    return { image: { dataType: "IMAGE", value } };
  }
  function publishOutputs() {
    for (const [nodeId, listeners] of outputSubscribers) {
      const next = outputs(nodeId);
      if (same(next, publishedOutputs.get(nodeId))) continue;
      publishedOutputs.set(nodeId, cloneDatabaseValue(next));
      for (const receive of listeners) receive(cloneDatabaseValue(next));
    }
  }
  const view = computed(() => ({
    ...confirmed.value,
    nodes: confirmed.value.nodes.map(item => {
      const copy = cloneDatabaseValue(item);
      for (const kind of ["config", "position", "label"] as const) {
        const draft = drafts.get(`${kind}:${item.id}`);
        if (draft) Object.assign(copy, { [kind]: draft.value });
      }
      return copy;
    }),
  }));

  function compareDrafts(own: boolean, snapshot: Frozen | undefined) {
    for (const draft of drafts.values()) {
      const captured = snapshot?.drafts.find(item => item.key === draft.key);
      if (own && captured) {
        const result = draft.kind === "document" ? document(draft.nodeId) : undefined;
        const resolved = draft.waiters.filter(waiter => waiter.version <= captured.version);
        draft.waiters = draft.waiters.filter(waiter => waiter.version > captured.version);
        for (const waiter of resolved) waiter.resolve(result ? cloneDatabaseValue(result) : undefined);
        if (draft.version <= captured.version) drafts.delete(draft.key);
        else {
          draft.baseValue = cloneDatabaseValue(base(draft.kind, draft.nodeId));
          draft.baseRevision = version(draft.kind, draft.nodeId);
          if (!queue.includes(draft.key)) queue.push(draft.key);
        }
      } else if (!same(base(draft.kind, draft.nodeId), draft.baseValue)
        || ((draft.kind === "config" || draft.kind === "document") && version(draft.kind, draft.nodeId) !== draft.baseRevision)) {
        conflict.value = `节点 ${node(draft.nodeId)?.label ?? draft.nodeId} 的${draft.kind === "document" ? "正文" : draft.kind === "config" ? "配置" : "编辑字段"}已更新，草稿已保留`;
        const pendingVersion = requestState.value === "sending" || requestState.value === "unknown"
          ? frozen.value?.drafts.find(item => item.key === draft.key)?.version ?? -1 : -1;
        for (const waiter of draft.waiters) if (waiter.version > pendingVersion) waiter.reject(new Error(conflict.value));
        draft.waiters = draft.waiters.filter(waiter => waiter.version <= pendingVersion);
      }
    }
  }

  function acknowledge(commandId: string, update: () => void) {
    const snapshot = frozen.value?.commandId === commandId ? frozen.value : undefined;
    update();
    compareDrafts(!!snapshot, snapshot);
    publishOutputs();
    if (snapshot) {
      snapshot.operation?.resolve();
      frozen.value = undefined;
      requestState.value = "idle";
      error.value = "";
      if (!sending) schedule(0);
    }
  }

  function applyChanges(commit: CanvasCommit) {
    if (confirmed.value.canvas.revision >= commit.revision) return;
    if (confirmed.value.canvas.revision !== commit.baseRevision) throw new Error("画布版本缺口，需要重新读取");
    const state = cloneDatabaseValue(confirmed.value);
    for (const change of commit.changes) {
      if (change.type === "nodeAdded") {
        state.nodes.push(change.node);
        if (change.document) state.documents.push(change.document);
      } else if (change.type === "nodeOutputUpdated") {
        state.outputs = [...(state.outputs ?? []).filter(output => output.nodeId !== change.nodeId || output.outputKey !== change.output.outputKey), change.output];
      } else if (change.type === "edgeAdded") state.edges.push(change.edge);
      else if (change.type === "edgeRemoved") state.edges = state.edges.filter(edge => edge.id !== change.edgeId);
      else if (change.type === "nodeDeleted") {
        state.nodes = state.nodes.filter(item => item.id !== change.nodeId);
        state.documents = state.documents.filter(item => item.nodeId !== change.nodeId);
        state.outputs = state.outputs?.filter(item => item.nodeId !== change.nodeId);
      } else {
        const item = state.nodes.find(item => item.id === change.nodeId);
        if (!item) throw new Error("画布事件缺少目标节点");
        if (change.type === "nodeMoved") item.position = change.position;
        if (change.type === "nodeRenamed") item.label = change.label;
        if (change.type === "nodeConfigUpdated") { item.config = change.config; item.configRevision = change.configRevision; }
      }
    }
    state.canvas.revision = commit.revision;
    confirmed.value = state;
  }

  async function reload() {
    const state = await databaseRequest<CanvasState>(`/canvases/${canvasId}`, "GET", undefined, signal);
    signal.throwIfAborted();
    confirmed.value = cloneDatabaseValue(state);
    generations.replace(state.jobs ?? []);
    compareDrafts(false, undefined);
    publishOutputs();
  }

  async function receiveCanvas(commit: CanvasCommit) {
    try { acknowledge(commit.commandId, () => applyChanges(commit)); }
    catch {
      conflict.value = "画布版本出现缺口，已保留草稿并重新读取";
      await reload();
      if (frozen.value?.commandId === commit.commandId) acknowledge(commit.commandId, () => {});
    }
  }
  function receiveDocument(commandId: string, item: DocumentDto) {
    acknowledge(commandId, () => {
      const previous = document(item.nodeId);
      if (!previous || previous.revision >= item.revision) return;
      confirmed.value = { ...confirmed.value, documents: confirmed.value.documents.map(value => value.id === item.id ? item : value) };
    });
  }

  function schedule(delay = 500) {
    clearTimeout(timer);
    timer = setTimeout(() => { void drain(); }, delay);
  }
  function saveDraft(kind: DraftKind, nodeId: string, value: unknown): Promise<unknown> {
    signal.throwIfAborted();
    if (!node(nodeId)) return Promise.reject(new Error("节点已删除"));
    const key = `${kind}:${nodeId}`;
    let draft = drafts.get(key);
    if (!draft && same(base(kind, nodeId), value)) return Promise.resolve(kind === "document" ? cloneDatabaseValue(document(nodeId)) : undefined);
    if (!draft) {
      draft = { key, kind, nodeId, value, baseValue: cloneDatabaseValue(base(kind, nodeId)), baseRevision: version(kind, nodeId), version: 0, waiters: [] };
      drafts.set(key, draft);
    }
    draft.value = cloneDatabaseValue(value);
    draft.version = ++editVersion;
    if (!queue.includes(key)) queue.push(key);
    const pending = new Promise<unknown>((resolve, reject) => draft!.waiters.push({ version: draft!.version, resolve, reject }));
    drafts.set(key, { ...draft });
    schedule();
    return pending;
  }
  function command(changes: CommandChange[]) {
    signal.throwIfAborted();
    if (conflict.value || requestState.value === "unknown" || requestState.value === "rejected") return Promise.reject(new Error("请先处理未确认命令或编辑冲突"));
    return new Promise<void>((resolve, reject) => {
      queue.push({ changes: cloneDatabaseValue(changes), resolve, reject });
      schedule(0);
    });
  }

  async function sendFrozen(snapshot: Frozen) {
    requestState.value = "sending";
    const mediaEdit = snapshot.operation?.changes[0]?.type === "mediaEdited";
    try {
      if (snapshot.method === "PUT") {
        const result = await databaseRequest<{ commandId: string; document: DocumentDto }>(snapshot.path, "PUT", snapshot.body, signal);
        if (!signal.aborted) receiveDocument(result.commandId, result.document);
      } else {
        const result = await databaseRequest<CanvasCommit>(snapshot.path, "POST", snapshot.body, signal, mediaEdit ? 135000 : undefined);
        if (!signal.aborted) await receiveCanvas(result);
      }
    } catch (cause) {
      if (signal.aborted || frozen.value !== snapshot) return;
      error.value = cause instanceof Error ? cause.message : "保存失败";
      if (!(cause instanceof DatabaseError) || cause.status >= 500 || cause.details.errorCode === "mediaEditInProgress") {
        if (!(cause instanceof DatabaseError)) error.value = "连接中断，保存结果尚未确认";
        requestState.value = "unknown";
        if (mediaEdit) snapshot.operation?.reject(new Error("媒体处理结果待核实，请在画布状态栏核实原请求"));
        return;
      }
      if (mediaEdit && cause.details.errorCode !== "commandIdConflict") {
        if (cause.status === 409) await reload().catch(() => {});
        if (frozen.value !== snapshot) return;
        frozen.value = undefined;
        requestState.value = "idle";
        error.value = "";
        snapshot.operation?.reject(cause);
        return;
      }
      requestState.value = "rejected";
      conflict.value = error.value;
      snapshot.operation?.reject(cause);
      for (const capture of snapshot.drafts) {
        const draft = drafts.get(capture.key);
        if (draft) {
          for (const waiter of draft.waiters) waiter.reject(cause);
          draft.waiters = [];
        }
      }
      await reload().catch(() => {});
    }
  }

  function freezeNext(): Frozen | undefined {
    const first = queue.shift();
    if (!first) return;
    const commandId = crypto.randomUUID();
    if (typeof first !== "string") return { commandId, path: `/canvases/${canvasId}/commands`, method: "POST",
      body: { commandId, expectedRevision: confirmed.value.canvas.revision, changes: first.changes }, drafts: [], operation: first };
    const draft = drafts.get(first);
    if (!draft) return;
    if (!same(base(draft.kind, draft.nodeId), draft.baseValue)
      || ((draft.kind === "config" || draft.kind === "document") && version(draft.kind, draft.nodeId) !== draft.baseRevision)) {
      conflict.value = "待提交字段已被更新，请处理保留的草稿";
      for (const waiter of draft.waiters) waiter.reject(new Error(conflict.value));
      draft.waiters = [];
      queue.unshift(first);
      return;
    }
    const captures = [{ key: first, version: draft.version }];
    if (draft.kind === "document") return { commandId, path: `/nodeDocuments/${document(draft.nodeId)!.id}`, method: "PUT",
      body: { commandId, expectedRevision: draft.baseRevision, content: draft.value }, drafts: captures };
    const change = draft.kind === "output"
      ? { type: "nodeOutputBound", nodeId: draft.nodeId, ...draft.value as { outputKey: string; assetId: string } }
      : draft.kind === "config"
      ? { type: "nodeConfigUpdated", nodeId: draft.nodeId, expectedConfigRevision: draft.baseRevision, config: draft.value }
      : draft.kind === "label" ? { type: "nodeRenamed", nodeId: draft.nodeId, label: draft.value }
        : { type: "nodeMoved", nodeId: draft.nodeId, position: draft.value };
    return { commandId, path: `/canvases/${canvasId}/commands`, method: "POST",
      body: { commandId, expectedRevision: confirmed.value.canvas.revision, changes: [change] }, drafts: captures };
  }

  function drain(): Promise<void> {
    if (sending) return sending;
    sending = (async () => {
      while (!signal.aborted && !conflict.value && requestState.value !== "unknown" && requestState.value !== "rejected") {
        const next = frozen.value ?? freezeNext();
        if (!next) { if (queue.length && !conflict.value) continue; break; }
        frozen.value = next;
        await sendFrozen(next);
      }
    })().finally(() => { sending = undefined; });
    return sending;
  }
  async function flushEdits() {
    clearTimeout(timer);
    await drain();
    if (conflict.value || requestState.value === "unknown" || requestState.value === "rejected") throw new Error(conflict.value || error.value || "命令结果尚未确认");
    if (queue.length || frozen.value) return flushEdits();
  }
  async function flush() { await flushEdits(); await generations.flush(); await uploads.flush(); await derivations.flush(); await flushEdits(); }
  async function retry() {
    if (!frozen.value || requestState.value !== "unknown" || sending) return;
    const snapshot = frozen.value;
    sending = sendFrozen(snapshot).finally(() => { sending = undefined; });
    await sending;
    if (!frozen.value) await drain();
  }
  async function resolveConflict(keep: boolean) {
    if (requestState.value === "unknown" || requestState.value === "sending") throw new Error("先核实在途命令，才能处理剩余草稿");
    await reload();
    if (keep && [...drafts.values()].some(draft => !node(draft.nodeId))) throw new Error("节点已删除，请先复制草稿，再放弃该草稿");
    if (keep) {
      const rejected = frozen.value;
      if (rejected?.operation) throw new Error("结构命令已拒绝，请复制待提交内容后放弃，再重新操作");
      for (const draft of drafts.values()) {
        draft.baseValue = cloneDatabaseValue(base(draft.kind, draft.nodeId));
        draft.baseRevision = version(draft.kind, draft.nodeId);
        if (!queue.includes(draft.key)) queue.push(draft.key);
      }
    } else {
      const discarded = new Error("用户已放弃未提交草稿");
      for (const draft of drafts.values()) for (const waiter of draft.waiters) waiter.reject(discarded);
      for (const item of queue) if (typeof item !== "string") item.reject(discarded);
      frozen.value?.operation?.reject(discarded);
      drafts.clear();
      queue.splice(0);
    }
    frozen.value = undefined;
    requestState.value = "idle";
    conflict.value = "";
    error.value = "";
    await drain();
  }

  const generations = createDatabaseGeneration(projectId, () => confirmed.value, flushEdits, signal);
  async function bindAsset(nodeId: string, outputKey: string, assetId: string) {
    const target = node(nodeId);
    const supported = outputKey === "image" && ["remote-imageNode", "remote-imageGenerationNode"].includes(target?.type ?? "")
      || outputKey === "video" && ["remote-videoNode", "remote-videoGenerationNode"].includes(target?.type ?? "")
      || outputKey === "audio" && ["remote-audioNode", "remote-audioGenerationNode"].includes(target?.type ?? "");
    if (!supported) throw new Error("输出端口与节点类型不匹配");
    await saveDraft("output", nodeId, { outputKey, assetId });
  }
  const uploads = createDatabaseAssets(projectId, () => confirmed.value, bindAsset, signal);
  const derivations = createDatabaseDerivations(projectId, () => confirmed.value, command, retry, () => requestState.value, signal);
  const stopCommandState = watch(requestState, state => derivations.commandStateChanged(state), { flush: "sync" });
  const persistence: NodePersistence = {
    mode: "database", capabilities: Object.freeze({ document: true, config: true, generation: true, assets: true }),
    derivations: derivations.host,
    listModels: generations.listModels,
    async createImageVariation(variation, inpaint, operationSignal) {
      const requestSignal = operationSignal ? AbortSignal.any([signal, operationSignal]) : signal;
      requestSignal.throwIfAborted();
      await flushEdits();
      requestSignal.throwIfAborted();
      const { source, node } = variation;
      if (!confirmed.value.outputs?.some(output => output.nodeId === source.nodeId && output.outputKey === source.outputKey && output.assetId === source.assetId)) {
        throw new Error("来源图片已变化，请重新操作");
      }
      if (inpaint) {
        const upload = (file: File) => uploadProjectAsset(projectId, crypto.randomUUID(), file, requestSignal);
        const [original, guide, mask] = await Promise.all([upload(inpaint.original), upload(inpaint.guide), upload(inpaint.mask)]);
        node.config.inpaint = { sourceNodeId: source.nodeId, sourceAssetId: source.assetId,
          originalAssetId: original.id, guideAssetId: guide.id, maskAssetId: mask.id };
      }
      requestSignal.throwIfAborted();
      await command([{ type: "imageVariationAdded", ...variation }]);
    },
    listVideoModels: generations.listVideoModels,
    listAudioModels: generations.listAudioModels,
    listSpeechModels: generations.listSpeechModels,
    createMusicEdit(sourceId, label, position, edit) {
      const nodeId = crypto.randomUUID();
      return command([
        { type: "nodeAdded", node: { id: nodeId, type: "remote-audioGenerationNode", label, position, config: { mode: "musicEdit", edit } } },
        { type: "edgeAdded", edge: { id: crypto.randomUUID(), sourceNodeId: sourceId, sourceHandle: "audio", targetNodeId: nodeId, targetHandle: "in" } },
      ]);
    },
    readGenerationArchive: generations.readGenerationArchive,
    processMedia(input) { return command([{ type: "mediaEdited", ...input }]); },
    createSpeechNode(sourceId, label, position) {
      const nodeId = crypto.randomUUID();
      return command([
        { type: "nodeAdded", node: { id: nodeId, type: "remote-audioGenerationNode", label, position, config: { mode: "speech", voice: "stella" } } },
        { type: "edgeAdded", edge: { id: crypto.randomUUID(), sourceNodeId: sourceId, sourceHandle: "text", targetNodeId: nodeId, targetHandle: "in" } },
      ]);
    },
    submitGeneration(nodeId, modelConfigVersion) {
      if (uploads.hasPending(nodeId)) return Promise.reject(new Error("请先完成或核实此节点的素材上传"));
      return generations.submitGeneration(nodeId, modelConfigVersion);
    },
    getGeneration: generations.getGeneration,
    cancelGeneration: generations.cancelGeneration,
    subscribeGeneration: generations.subscribeGeneration,
    retryGeneration: generations.retryGeneration,
    listGenerationResults: generations.listGenerationResults,
    acquireAssetUrl: generations.acquireAssetUrl,
    uploadAsset: uploads.uploadAsset,
    retryAssetUpload: uploads.retryAssetUpload,
    discardAssetUpload(nodeId) {
      if (drafts.has(`output:${nodeId}`)) throw new Error("请先在画布冲突提示中处理素材绑定草稿");
      uploads.discardAssetUpload(nodeId);
    },
    subscribeAssetUpload: uploads.subscribeAssetUpload,
    bindAsset,
    listAssetOutputs() {
      return (confirmed.value.outputs ?? []).flatMap(output => {
        const source = node(output.nodeId);
        return source && output.assetId && output.mimeType
          ? [{ nodeId: source.id, label: source.label, outputKey: output.outputKey, assetId: output.assetId, mimeType: output.mimeType }] : [];
      });
    },
    async readDocument(nodeId) { return cloneDatabaseValue(document(nodeId) ?? (() => { throw new Error("正文不存在"); })()); },
    saveDocument: (nodeId, content) => saveDraft("document", nodeId, content) as Promise<DocumentDto>,
    async saveConfig(nodeId, config) { await saveDraft("config", nodeId, writableConfig(config)); },
    completeDirectorTurn(nodeId, input, requestSignal) {
      return databaseRequest(`/canvases/${canvasId}/nodes/${nodeId}/directorModel`, "POST", input, AbortSignal.any([signal, requestSignal]), 95000);
    },
    subscribeOutputs(nodeId, receive) {
      let listeners = outputSubscribers.get(nodeId);
      if (!listeners) outputSubscribers.set(nodeId, listeners = new Set());
      listeners.add(receive);
      const next = outputs(nodeId);
      publishedOutputs.set(nodeId, cloneDatabaseValue(next));
      receive(next);
      return () => {
        listeners!.delete(receive);
        if (!listeners!.size) { outputSubscribers.delete(nodeId); publishedOutputs.delete(nodeId); }
      };
    },
    async renameNode(nodeId, label) { await saveDraft("label", nodeId, label); },
    removeNode(nodeId) {
      if (uploads.hasPending(nodeId)) return Promise.reject(new Error("请先完成或核实此节点的素材上传"));
      return command([{ type: "nodeDeleted", nodeId }]);
    },
    removeEdges: edgeIds => command(edgeIds.map(edgeId => ({ type: "edgeRemoved", edgeId }))),
    flush,
  };
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    stopCommandState();
    const cause = new Error("项目上下文已释放");
    for (const draft of drafts.values()) for (const waiter of draft.waiters) waiter.reject(cause);
    for (const item of queue) if (typeof item !== "string") item.reject(cause);
    frozen.value?.operation?.reject(cause);
    outputSubscribers.clear();
    publishedOutputs.clear();
  }, { once: true });
  return { projectId, canvasId, confirmed, view, drafts, dirty, conflict, requestState, error, persistence, pendingCommand,
    command, flush, retry, resolveConflict, reload, receiveCanvas, receiveDocument, outputs, receiveGeneration: generations.receive, generationUnknown: generations.unknown,
    receiveAsset(asset: Parameters<typeof uploads.receive>[0], requestId: string) { uploads.receive(asset, requestId); derivations.receive(asset, requestId); },
    derivations: derivations.states,
    orphanUploads: uploads.orphanUploads,
    moveNode: (nodeId: string, position: NodeDto["position"]) => saveDraft("position", nodeId, position),
    replace(state: CanvasState) { confirmed.value = cloneDatabaseValue(state); generations.replace(state.jobs ?? []); compareDrafts(false, undefined); publishOutputs(); },
  };
}

export type DatabaseCanvas = ReturnType<typeof createDatabaseCanvas>;
