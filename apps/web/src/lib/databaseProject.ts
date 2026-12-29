import { ref, shallowReactive, shallowRef } from "vue";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { databaseRequest, DatabaseError, type CanvasCommit, type CanvasMeta, type ProjectDto, type ProjectEvent, type ProjectSnapshot } from "./databaseApi";
import type { AssetDto, DocumentDto, GenerationJob } from "@toonflow/nodes-scaffold/nodePersistence";
import { createDatabaseCanvas } from "./databaseCanvas";

export function createDatabaseProject(projectId: string) {
  const lifetime = new AbortController();
  const project = shallowRef<ProjectDto>();
  const sessions = shallowReactive(new Map<string, ReturnType<typeof createDatabaseCanvas>>());
  const eventState = ref("正在连接");
  const loading = ref(true);
  const knowledgeEvent = ref(0);
  const error = ref("");
  let cursor = 0;
  let stream: AbortController | undefined;
  let eventTask: Promise<void> | undefined;
  let loadTask: Promise<void> | undefined;

  async function snapshot() {
    const result = await databaseRequest<ProjectSnapshot>(`/projects/${projectId}/snapshot`, "GET", undefined, lifetime.signal);
    lifetime.signal.throwIfAborted();
    project.value = result.project;
    const live = new Set(result.canvases.map(state => state.canvas.id));
    for (const state of result.canvases) {
      const existing = sessions.get(state.canvas.id);
      if (existing) existing.replace(state);
      else sessions.set(state.canvas.id, createDatabaseCanvas(projectId, state, lifetime.signal));
    }
    for (const id of sessions.keys()) if (!live.has(id)) sessions.delete(id);
    cursor = result.projectSequence;
    knowledgeEvent.value++;
  }
  async function receive(event: ProjectEvent) {
    if (event.protocolVersion !== 1 || event.projectId !== projectId || !Number.isSafeInteger(event.sequence)) throw new Error("项目事件格式无效");
    if (event.sequence <= cursor) return;
    if (event.sequence !== cursor + 1) throw new Error("项目事件序号不连续");
    if (event.type === "canvasCreated") {
      const meta = event.payload.canvas as CanvasMeta;
      if (!sessions.has(meta.id)) sessions.set(meta.id, createDatabaseCanvas(projectId, { canvas: meta, nodes: [], edges: [], documents: [] }, lifetime.signal));
    } else if (event.type === "canvasChanged") {
      const commit = { ...event.payload, commandId: event.commandId ?? "" } as CanvasCommit;
      const session = sessions.get(commit.canvasId);
      if (!session) throw new Error("事件对应的画布未加载");
      await session.receiveCanvas(commit);
    } else if (event.type === "documentUpdated") {
      const document = event.payload.document as DocumentDto;
      const session = [...sessions.values()].find(value => value.confirmed.value.nodes.some(node => node.id === document.nodeId));
      if (session) session.receiveDocument(event.commandId ?? "", document);
    } else if (event.type === "projectCreated") project.value = event.payload.project as ProjectDto;
    else if (event.type === "generationJobUpdated") {
      const job = event.payload.job as GenerationJob;
      const session = sessions.get(job.canvasId);
      if (!session) throw new Error("事件对应的画布未加载");
      session.receiveGeneration(job, event.commandId);
    }
    else if (event.type === "assetCreated") {
      const asset = event.payload.asset as AssetDto;
      const requestId = event.payload.requestId;
      if (!asset || typeof requestId !== "string") throw new Error("资源事件格式无效");
      for (const session of sessions.values()) session.receiveAsset(asset, requestId);
    }
    else if (event.type === "knowledgeChanged" || event.type === "knowledgeVersionUpdated") knowledgeEvent.value++;
    else throw new Error("收到不支持的项目事件");
    cursor = event.sequence;
  }
  async function listen() {
    let attempt = 0;
    const subscription = new AbortController();
    stream = subscription;
    const signal = AbortSignal.any([lifetime.signal, subscription.signal]);
    while (!signal.aborted) {
      const connection = new AbortController();
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      function observeActivity() {
        clearTimeout(idleTimer);
        // ACT: 服务端每 15 秒发心跳；45 秒无字节时主动重连，覆盖代理未结束的半开连接。
        idleTimer = setTimeout(() => connection.abort(), 45000);
      }
      observeActivity();
      try {
        const response = await fetch(`/api/v2/projects/${projectId}/events?after=${cursor}`, {
          headers: { "x-toonflow-workspace": "1" }, signal: AbortSignal.any([signal, connection.signal]),
        });
        if (!response.ok) {
          const result = await response.json();
          throw new DatabaseError(response.status, result.data ?? {}, result.message || "事件订阅失败");
        }
        if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("事件流格式无效");
        eventState.value = "已连接";
        const activityStream = new TransformStream<string, string>({
          transform(chunk, controller) { observeActivity(); controller.enqueue(chunk); },
        });
        const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(activityStream).pipeThrough(new EventSourceParserStream()).getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            try { await receive(JSON.parse(value.data)); }
            catch (cause) {
              for (const session of sessions.values()) if (session.dirty.value) session.conflict.value = "事件同步中断，草稿已保留，请处理后继续";
              await snapshot();
              throw cause;
            }
            attempt = 0;
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
        if (signal.aborted) return;
        throw new Error("事件连接已断开");
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof DatabaseError && [401, 403, 404].includes(cause.status)) { eventState.value = cause.message; return; }
        if (cause instanceof DatabaseError && cause.details.errorCode === "invalidCursor") {
          try { await snapshot(); }
          catch (cause) { error.value = cause instanceof Error ? cause.message : "重新读取项目失败"; }
        }
        eventState.value = "连接已断开，正在补读";
      } finally { clearTimeout(idleTimer); }
      const delay = Math.min(10000, 1000 * 2 ** attempt++);
      await new Promise<void>(resolve => {
        const timer = setTimeout(done, delay);
        function done() { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); }
        signal.addEventListener("abort", done, { once: true });
        if (signal.aborted) done();
      });
      if (signal.aborted) return;
    }
  }
  function load(): Promise<void> {
    if (loadTask) return loadTask;
    loadTask = (async () => {
      loading.value = true;
      error.value = "";
      try {
        // 重新加载整个项目时先停止旧流，新的水位只能来自同一份项目快照。
        stream?.abort();
        await eventTask;
        await snapshot();
        eventTask = listen();
      } catch (cause) { error.value = cause instanceof Error ? cause.message : "读取数据库项目失败"; }
      finally { loading.value = false; }
    })().finally(() => { loadTask = undefined; });
    return loadTask;
  }
  async function flush() { for (const session of sessions.values()) await session.flush(); }
  function dispose() { lifetime.abort(); stream?.abort(); }
  return { projectId, project, sessions, loading, error, eventState, knowledgeEvent, load, flush, dispose, signal: lifetime.signal };
}
