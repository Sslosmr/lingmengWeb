import { inject } from "vue";
import { ElMessage } from "element-plus";
import type { createDatabaseProject } from "@/lib/databaseProject";
import { databaseRequest, DatabaseError, type CanvasState } from "@/lib/databaseApi";
import type { MentionPage, MentionNode, MentionOutput, MentionQuery } from "@toonflow/server/agent/mentionSources";
import type { AgentAttachment, AgentMention, AgentSkillOption } from "./types";

export type AgentTeam = { name: "storyboardTeam"; label: string; description: string };
export type AgentInputCapabilities = {
  images: boolean; videos: boolean; maxAttachments: number; maxMentions: number; maxImages: number; maxTextBytes: number;
  skills: AgentSkillOption[];
  teams?: AgentTeam[];
};
export type DatabaseInput = { prompt: string; attachments: AgentAttachment[]; mentions: AgentMention[] };
export type DatabaseAttachment = { kind: "image" | "video"; assetId: string; name: string } | { kind: "text"; attachmentId: string };
export type DatabaseMention = { refId: string; canvasId: string; nodeId: string; outputKey?: string };
export type InputReference = {
  refId: string; tokenId?: string; kind: "image" | "video" | "text" | "node"; name: string; content?: string; attachmentId?: string;
  canvasId?: string; canvasName?: string; outputKey?: string;
  node?: { id: string; type: string; label: string; config: Record<string, unknown>; activeJobId?: string | null };
  document?: { content: string; revision: number };
  asset?: { id: string; mimeType: string; mediaType: string };
  output?: { outputKey: string; sourceJobId?: string | null } | null;
};
export type InputSnapshot = { messageId: string; references: InputReference[] };

export function databaseAttachmentAccept(capabilities?: AgentInputCapabilities) {
  return [".txt,.md", capabilities?.images && ".png,.jpg,.jpeg,.webp", capabilities?.videos && ".mp4,.webm"].filter(Boolean).join(",");
}

export function addDatabaseAttachments(files: File[], attachments: AgentAttachment[], capabilities?: AgentInputCapabilities) {
  const mediaTypes: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", mp4: "video/mp4", webm: "video/webm" };
  const limit = capabilities?.maxAttachments ?? 8;
  for (const file of files) {
    const extension = file.name.split(".").at(-1)?.toLowerCase();
    const text = extension === "txt" || extension === "md";
    const mimeType = text ? "text/plain" : mediaTypes[extension ?? ""];
    if (!mimeType) { ElMessage.warning("仅支持 PNG、JPEG、WebP、MP4、WebM、TXT 和 Markdown"); continue; }
    if (!text && !capabilities?.images) { ElMessage.warning("当前 Agent 未启用图片输入"); continue; }
    const video = mimeType.startsWith("video/");
    if (video && !capabilities?.videos) { ElMessage.warning("当前未启用视频抽帧，请检查后端 FFmpeg 配置"); continue; }
    const maxBytes = text ? 1048576 : video ? 104857600 : 52428800;
    if (!file.size || file.size > maxBytes) { ElMessage.warning("附件不能为空；文本上限 1 MiB，图片 50 MiB，视频 100 MiB"); continue; }
    if (attachments.length >= limit) { ElMessage.warning(`每条消息最多添加 ${limit} 个附件`); break; }
    attachments.push({ name: file.name, path: "", mimeType, file });
  }
}

export function useDatabaseInputProject() {
  return inject<ReturnType<typeof createDatabaseProject> | undefined>("databaseProject", undefined);
}

export async function uploadDatabaseAttachments(projectId: string, attachments: AgentAttachment[], signal: AbortSignal): Promise<DatabaseAttachment[]> {
  const result: DatabaseAttachment[] = [];
  for (const attachment of attachments) {
    attachment.database ??= { projectId, requestId: crypto.randomUUID() };
    const identity = attachment.database;
    if (identity.projectId !== projectId) throw new Error("附件属于另一个项目，请重新添加");
    if (!identity.assetId && !identity.attachmentId) {
      if (!attachment.file) throw new Error(`附件 ${attachment.name} 尚未上传`);
      const media = /^(image|video)\//.test(attachment.mimeType);
      const form = new FormData();
      form.set("requestId", identity.requestId);
      form.set("file", new Blob([attachment.file], { type: attachment.mimeType }), attachment.name);
      const endpoint = media ? "assets" : "agentAttachments";
      const response = await fetch(`/api/v2/projects/${projectId}/${endpoint}`, {
        method: "POST", headers: { "x-toonflow-workspace": "1" }, body: form,
        signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
      });
      const body = await response.json();
      if (!response.ok || body.code !== 200) throw new DatabaseError(response.status, body.data ?? {}, body.message || "附件上传失败");
      signal.throwIfAborted();
      if (media) identity.assetId = body.data.asset.id;
      else identity.attachmentId = body.data.attachment.id;
    }
    if (identity.assetId) {
      const kind = attachment.mimeType.startsWith("video/") ? "video" : "image";
      result.push({ kind, assetId: identity.assetId, name: attachment.name });
    }
    else if (identity.attachmentId) result.push({ kind: "text", attachmentId: identity.attachmentId });
  }
  return result;
}

export function databaseMentionInput(projectId: string, mention: AgentMention): DatabaseMention {
  const identity = mention.database;
  if (!identity || identity.projectId !== projectId) throw new Error("提及不属于当前数据库项目");
  return { refId: mention.id, canvasId: identity.canvasId, nodeId: identity.nodeId, outputKey: identity.outputKey };
}

export function snapshotDisplay(projectId: string, snapshot: InputSnapshot) {
  const attachments: AgentAttachment[] = [];
  const mentions: AgentMention[] = [];
  for (const reference of snapshot.references) {
    if (reference.kind !== "node") {
      attachments.push({
        name: reference.name, path: "", mimeType: reference.asset?.mimeType ?? "text/plain",
        database: { projectId, requestId: reference.refId, assetId: reference.asset?.id, attachmentId: reference.attachmentId },
      });
      continue;
    }
    const node = reference.node;
    if (!node || !reference.canvasId) continue;
    const outputKey = reference.outputKey ?? reference.output?.outputKey;
    let dataType = "STRING";
    let value: unknown = reference.document?.content ?? JSON.stringify({ ...node, output: reference.output ?? "暂无产物" }, null, 2);
    if (reference.asset) {
      dataType = reference.asset.mediaType.toUpperCase();
      value = { url: reference.asset.id, mimeType: reference.asset.mimeType };
    }
    mentions.push({
      id: reference.tokenId ?? reference.refId, label: reference.name,
      source: { kind: "canvas", canvasId: reference.canvasId, canvasName: reference.canvasName ?? "", nodeId: node.id, nodeName: node.label, outputId: outputKey ?? "", outputName: outputKey ?? "节点信息" },
      dataType, value, database: { projectId, canvasId: reference.canvasId, nodeId: node.id, outputKey },
    });
  }
  return { attachments, mentions };
}

export function useDatabaseMentionSources(getProjectId: () => string | undefined) {
  const project = useDatabaseInputProject();

  async function state(canvasId: string, signal?: AbortSignal): Promise<CanvasState> {
    const projectId = getProjectId();
    if (!projectId) throw new Error("请先打开数据库项目");
    const loaded = project?.sessions.get(canvasId)?.view.value;
    if (loaded) return loaded;
    const data = await databaseRequest<CanvasState>(`/canvases/${canvasId}`, "GET", undefined, signal);
    if (data.canvas.projectId !== projectId) throw new Error("画布不属于当前项目");
    return data;
  }

  function outputsFor(data: CanvasState, nodeId: string): MentionOutput[] {
    const node = data.nodes.find(item => item.id === nodeId);
    if (!node) throw new Error("节点不存在");
    const result: MentionOutput[] = [{ id: "node", name: "节点信息", dataType: "STRING", preview: "身份、配置及发送时的内容", available: true }];
    for (const handle of node.handles) {
      if (handle.type !== "source") continue;
      const output = data.outputs?.find(item => item.nodeId === nodeId && item.outputKey === handle.id);
      const document = data.documents.find(item => item.nodeId === nodeId);
      const available = !!output?.assetId || !!document;
      let dataType = "STRING";
      if (typeof handle.dataType === "string") dataType = handle.dataType;
      result.push({ id: handle.id, name: handle.id, dataType, available, preview: available ? "发送时固定输出版本" : "暂无产物" });
    }
    return result;
  }

  return {
    currentCanvasId: () => "",
    async canvases(signal?: AbortSignal) {
      if (project) return [...project.sessions.values()].map(item => ({ id: item.canvasId, name: item.confirmed.value.canvas.name }));
      const data = await databaseRequest<{ canvases: { id: string; name: string }[] }>(`/projects/${getProjectId()}/canvases`, "GET", undefined, signal);
      return data.canvases;
    },
    async nodes(options: MentionQuery & { canvasId: string }): Promise<MentionPage<MentionNode>> {
      const data = await state(options.canvasId, options.signal);
      const query = options.query?.trim().toLocaleLowerCase() ?? "";
      const items: MentionNode[] = [];
      for (const node of data.nodes) {
        if (!`${node.label} ${node.id}`.toLocaleLowerCase().includes(query)) continue;
        let outputCount = 1;
        for (const handle of node.handles) {
          if (handle.type === "source") outputCount++;
        }
        items.push({ id: node.id, name: node.label, outputCount, available: true });
      }
      return { items };
    },
    async outputs(options: { canvasId: string; nodeId: string; signal?: AbortSignal }) {
      return outputsFor(await state(options.canvasId, options.signal), options.nodeId);
    },
    async selectCanvas(options: { canvasId: string; nodeId: string; outputId: string; signal?: AbortSignal }): Promise<AgentMention> {
      const data = await state(options.canvasId, options.signal);
      const node = data.nodes.find(item => item.id === options.nodeId);
      if (!node) throw new Error("节点不存在");
      const reference: InputReference = { refId: crypto.randomUUID(), tokenId: crypto.randomUUID(), kind: "node", name: node.label, node, canvasId: data.canvas.id, canvasName: data.canvas.name };
      if (options.outputId !== "node") reference.outputKey = options.outputId;
      reference.document = data.documents.find(item => item.nodeId === node.id);
      const output = data.outputs?.find(item => item.nodeId === node.id && (!reference.outputKey || item.outputKey === reference.outputKey));
      reference.output = output;
      if (output?.assetId && output.mimeType) reference.asset = { id: output.assetId, mimeType: output.mimeType, mediaType: output.dataType };
      return snapshotDisplay(getProjectId()!, { messageId: "", references: [reference] }).mentions[0]!;
    },
  };
}
