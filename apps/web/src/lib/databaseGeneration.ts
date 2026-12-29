import { computed, shallowReactive } from "vue";
import type { AssetUrl, AudioGenerationModel, GenerationJob, GenerationModel, GenerationState, SpeechModel, VideoGenerationModel } from "@toonflow/nodes-scaffold/nodePersistence";
import { cloneDatabaseValue, databaseRequest, DatabaseError, type CanvasState } from "./databaseApi";

type Pending = { action: "submit" | "cancel"; path: string; body: Record<string, unknown>; accepted?: GenerationJob };
const terminalStates = new Set(["succeeded", "failed", "cancelled"]);

export function createDatabaseGeneration(projectId: string, readState: () => CanvasState, flushEdits: () => Promise<void>, signal: AbortSignal) {
  const jobs = shallowReactive(new Map<string, GenerationJob>());
  const pending = shallowReactive(new Map<string, Pending>());
  const running = shallowReactive(new Map<string, Promise<GenerationJob>>());
  const errors = new Map<string, string>();
  const subscribers = new Map<string, Set<(state: GenerationState) => void>>();
  const assetUrls = new Map<string, { users: number; controller: AbortController; url: Promise<string> }>();
  const canvasId = readState().canvas.id;
  const dirty = computed(() => pending.size > 0 || running.size > 0);
  const unknown = computed(() => [...pending.keys()].some(nodeId => !running.has(nodeId)));

  function current(nodeId: string) {
    return [...jobs.values()].filter(job => job.nodeId === nodeId)
      .sort((left, right) => Number(!terminalStates.has(right.status)) - Number(!terminalStates.has(left.status))
        || Date.parse(right.createdAt) - Date.parse(left.createdAt) || (right.createdAt > left.createdAt ? 1 : right.createdAt < left.createdAt ? -1 : 0))[0];
  }
  function state(nodeId: string): GenerationState {
    return { job: current(nodeId), requestState: running.has(nodeId) ? "sending" : pending.has(nodeId) ? "unknown" : "idle",
      pendingAction: pending.get(nodeId)?.action, error: errors.get(nodeId) ?? "" };
  }
  function publish(nodeId: string) {
    for (const receive of subscribers.get(nodeId) ?? []) receive(cloneDatabaseValue(state(nodeId)));
  }
  function receive(job: GenerationJob, requestId?: string | null) {
    if (job.projectId !== projectId || job.canvasId !== canvasId) throw new Error("任务不属于当前画布");
    const previous = jobs.get(job.id);
    if (!previous || previous.stateVersion < job.stateVersion) jobs.set(job.id, cloneDatabaseValue(job));
    const snapshot = pending.get(job.nodeId);
    if (snapshot && requestId === snapshot.body.requestId) {
      snapshot.accepted = jobs.get(job.id)!;
      pending.delete(job.nodeId);
      errors.delete(job.nodeId);
    }
    publish(job.nodeId);
  }
  async function getGeneration(jobId: string) {
    const result = await databaseRequest<{ job: GenerationJob }>(`/generationJobs/${jobId}`, "GET", undefined, signal);
    signal.throwIfAborted();
    receive(result.job);
    return jobs.get(jobId)!;
  }
  async function readGenerationArchive(jobId: string) {
    const response = await fetch(`/api/v2/generationJobs/${jobId}/archive?projectId=${encodeURIComponent(projectId)}`, {
      headers: { "x-toonflow-workspace": "1" }, signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    });
    if (!response.ok || response.headers.get("content-type") !== "application/zip") throw new Error("分轨归档不可用");
    return response.blob();
  }
  async function send(nodeId: string, snapshot: Pending) {
    try {
      const result = await databaseRequest<{ job: GenerationJob }>(snapshot.path, "POST", snapshot.body, signal);
      signal.throwIfAborted();
      receive(result.job, snapshot.body.requestId as string);
      return jobs.get(result.job.id)!;
    } catch (cause) {
      if (snapshot.accepted) return snapshot.accepted;
      if (signal.aborted) throw cause;
      if (cause instanceof DatabaseError && cause.status < 500) {
        pending.delete(nodeId);
        const existingId = cause.details.jobId;
        if (cause.details.errorCode === "activeJobExists" && typeof existingId === "string") {
          errors.delete(nodeId);
          return getGeneration(existingId);
        }
        if (snapshot.action === "cancel") {
          const jobId = current(nodeId)?.id;
          if (jobId) await getGeneration(jobId).catch(() => {});
        }
      }
      errors.set(nodeId, cause instanceof Error ? cause.message : "任务请求失败");
      throw cause;
    }
  }
  function run(nodeId: string, prepare: () => Promise<Pending | GenerationJob>) {
    signal.throwIfAborted();
    const previous = running.get(nodeId);
    if (previous) return previous;
    const task = (async () => {
      errors.delete(nodeId);
      const request = pending.get(nodeId) ?? await prepare();
      if ("id" in request) return request;
      pending.set(nodeId, request);
      publish(nodeId);
      return send(nodeId, request);
    })().catch(cause => {
      if (!signal.aborted) errors.set(nodeId, cause instanceof Error ? cause.message : "任务请求失败");
      throw cause;
    }).finally(() => { running.delete(nodeId); publish(nodeId); });
    running.set(nodeId, task);
    publish(nodeId);
    return task;
  }
  function submitGeneration(nodeId: string, modelConfigVersion: number) {
    return run(nodeId, async () => {
      await flushEdits();
      signal.throwIfAborted();
      const job = current(nodeId);
      if (job && !terminalStates.has(job.status)) return job;
      const state = readState();
      const node = state.nodes.find(item => item.id === nodeId);
      if (!node) throw new Error("节点已删除");
      const sources = new Set(state.edges.filter(edge => edge.targetNodeId === nodeId).map(edge => edge.sourceNodeId));
      const mediaEdges = state.edges.filter(edge => edge.targetNodeId === nodeId && ["image", "video", "audio"].includes(edge.sourceHandle));
      const mediaVersions = mediaEdges.map(edge => {
        const output = state.outputs?.find(output => output.nodeId === edge.sourceNodeId && output.outputKey === edge.sourceHandle);
        if (!output?.assetId) throw new Error("参考节点尚无可用素材输出");
        return { sourceNodeId: edge.sourceNodeId, sourceHandle: edge.sourceHandle, assetId: output.assetId };
      });
      return { action: "submit", path: "/generationJobs", body: { requestId: crypto.randomUUID(), projectId, canvasId, nodeId,
        expectedCanvasRevision: state.canvas.revision, expectedConfigRevision: node.configRevision,
        expectedModelConfigVersion: modelConfigVersion, documentVersions: state.documents.filter(doc => sources.has(doc.nodeId))
          .map(doc => ({ documentId: doc.id, revision: doc.revision })), mediaVersions } };
    });
  }
  function cancelGeneration(jobId: string, expectedStateVersion: number) {
    const job = jobs.get(jobId);
    if (!job) return Promise.reject(new Error("任务尚未加载"));
    return run(job.nodeId, async () => ({ action: "cancel", path: `/generationJobs/${jobId}/cancel`,
      body: { requestId: crypto.randomUUID(), expectedStateVersion } }));
  }
  function acquireAssetUrl(assetId: string): AssetUrl {
    signal.throwIfAborted();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assetId)) throw new Error("资源身份无效");
    let entry = assetUrls.get(assetId);
    if (!entry) {
      const controller = new AbortController();
      const url = fetch(`/api/v2/assets/${assetId}/content?projectId=${projectId}`, {
        headers: { "x-toonflow-workspace": "1" }, signal: AbortSignal.any([signal, controller.signal, AbortSignal.timeout(120000)]),
      }).then(async response => {
        if (!response.ok) throw new Error("素材资源读取失败");
        const blob = await response.blob();
        const supported = ["image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm", "audio/mpeg", "audio/wav", "audio/mp4"];
        const maxBytes = blob.type.startsWith("image/") ? 52428800 : 104857600;
        if (!supported.includes(blob.type) || !blob.size || blob.size > maxBytes) throw new Error("素材资源格式或大小无效");
        return URL.createObjectURL(blob);
      });
      entry = { users: 0, controller, url };
      assetUrls.set(assetId, entry);
    }
    const acquired = entry;
    acquired.users++;
    let released = false;
    return { url: acquired.url, release() {
      if (released) return;
      released = true;
      if (--acquired.users > 0) return;
      if (assetUrls.get(assetId) === acquired) assetUrls.delete(assetId);
      acquired.controller.abort();
      void acquired.url.then(url => URL.revokeObjectURL(url), () => {});
    } };
  }
  function replace(next: GenerationJob[]) {
    // 同项目重读时保留已确认的较新 HTTP 结果，避免较早快照覆盖进度；项目游标仍只由项目快照推进。
    for (const job of next) receive(job);
    for (const nodeId of subscribers.keys()) publish(nodeId);
  }
  replace(readState().jobs ?? []);
  signal.addEventListener("abort", () => {
    subscribers.clear();
    for (const entry of assetUrls.values()) {
      entry.controller.abort();
      void entry.url.then(url => URL.revokeObjectURL(url), () => {});
    }
    assetUrls.clear();
  }, { once: true });
  return { dirty, unknown, receive, replace, submitGeneration, cancelGeneration, getGeneration, acquireAssetUrl, readGenerationArchive,
    listGenerationResults(nodeId: string) {
      return [...jobs.values()]
        .flatMap(job => job.nodeId === nodeId && job.status === "succeeded" && job.resultAssetId
          ? [{ assetId: job.resultAssetId, createdAt: job.completedAt ?? job.createdAt }] : [])
        .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
    },
    async listModels() { return (await databaseRequest<{ models: GenerationModel[] }>("/models", "GET", undefined, signal)).models; },
    async listVideoModels() { return (await databaseRequest<{ models: VideoGenerationModel[] }>("/models?mediaType=video", "GET", undefined, signal)).models; },
    async listAudioModels() { return (await databaseRequest<{ models: AudioGenerationModel[] }>("/models?mediaType=audio", "GET", undefined, signal)).models; },
    async listSpeechModels() { return (await databaseRequest<{ models: SpeechModel[] }>("/models?mediaType=speech", "GET", undefined, signal)).models; },
    retryGeneration(nodeId: string) {
      if (!pending.has(nodeId)) return Promise.reject(new Error("没有待核实的任务请求"));
      return run(nodeId, async () => pending.get(nodeId)!);
    },
    subscribeGeneration(nodeId: string, receiveState: (state: GenerationState) => void) {
      let listeners = subscribers.get(nodeId);
      if (!listeners) subscribers.set(nodeId, listeners = new Set());
      listeners.add(receiveState);
      receiveState(cloneDatabaseValue(state(nodeId)));
      return () => { listeners!.delete(receiveState); if (!listeners!.size) subscribers.delete(nodeId); };
    },
    async flush() {
      await Promise.all([...running.values()]);
      if (pending.size) throw new Error("存在结果待核实的生成或取消请求，请先核实原请求");
    },
  };
}
