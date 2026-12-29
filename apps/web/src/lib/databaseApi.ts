import type { DerivationSource, DerivedMedia, DocumentDto, GenerationJob, ImageVariation, MediaEditInput, SceneRenderSource } from "@toonflow/nodes-scaffold/nodePersistence";
import type { NodeHandle } from "@toonflow/nodes-scaffold/connection";

export type ProjectDto = { id: string; name: string; createdAt: string; updatedAt: string };
export type CanvasMeta = { id: string; projectId: string; name: string; revision: number };
export type NodeDto = {
  id: string; type: "remote-textNode" | "remote-imageNode" | "remote-videoNode" | "remote-audioNode" | "remote-imageGenerationNode" | "remote-videoGenerationNode" | "remote-audioGenerationNode" | "remote-director3dNode"; label: string; handles: NodeHandle[];
  position: { x: number; y: number }; config: Record<string, unknown>; configRevision: number;
  activeJobId?: string | null;
};
export type EdgeDto = { id: string; sourceNodeId: string; sourceHandle: string; targetNodeId: string; targetHandle: string };
export type OutputDto = { nodeId: string; outputKey: string; dataType: "text" | "image" | "video" | "audio"; documentId: string | null; assetId: string | null; sourceJobId: string | null; mimeType?: string | null };
export type CanvasState = { canvas: CanvasMeta; nodes: NodeDto[]; edges: EdgeDto[]; documents: DocumentDto[]; outputs?: OutputDto[]; jobs?: GenerationJob[] };
export type ProjectSnapshot = { project: ProjectDto; projectSequence: number; canvases: CanvasState[] };
export type CanvasChange =
  | { type: "nodeAdded"; node: NodeDto; document?: DocumentDto }
  | { type: "nodeMoved"; nodeId: string; position: { x: number; y: number } }
  | { type: "nodeRenamed"; nodeId: string; label: string }
  | { type: "nodeConfigUpdated"; nodeId: string; config: Record<string, unknown>; configRevision: number }
  | { type: "nodeOutputUpdated"; nodeId: string; output: OutputDto }
  | { type: "nodeDeleted"; nodeId: string }
  | { type: "edgeAdded"; edge: EdgeDto }
  | { type: "edgeRemoved"; edgeId: string };
export type CommandChange =
  | { type: "derivedImagesAdded"; source: DerivationSource; images: (DerivedMedia & { edgeId?: string })[] }
  | { type: "sceneVideoAdded"; source: SceneRenderSource; video: DerivedMedia }
  | ({ type: "imageVariationAdded" } & ImageVariation)
  | ({ type: "mediaEdited" } & MediaEditInput)
  | { type: "nodeAdded"; node: { id: string; type: NodeDto["type"]; position: { x: number; y: number }; label?: string; config?: Record<string, unknown> } }
  | { type: "nodeMoved"; nodeId: string; position: { x: number; y: number } }
  | { type: "nodeRenamed"; nodeId: string; label: string }
  | { type: "nodeConfigUpdated"; nodeId: string; config: Record<string, unknown>; expectedConfigRevision: number }
  | { type: "nodeDeleted"; nodeId: string }
  | { type: "nodeOutputBound"; nodeId: string; outputKey: string; assetId: string }
  | { type: "edgeAdded"; edge: EdgeDto }
  | { type: "edgeRemoved"; edgeId: string };
export type CanvasCommit = { commandId: string; canvasId: string; baseRevision: number; revision: number; changes: CanvasChange[] };
export type ProjectEvent = {
  protocolVersion: number; projectId: string; sequence: number; type: string; commandId: string | null;
  payload: Record<string, unknown>;
};

export class DatabaseError extends Error {
  constructor(public status: number, public details: Record<string, unknown>, message: string) { super(message); }
}

export async function databaseRequest<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal, timeoutMs = 15000): Promise<T> {
  const response = await fetch(`/api/v2${path}`, {
    method, headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
  });
  const result = await response.json();
  if (!response.ok || result.code !== 200) throw new DatabaseError(response.status, result.data ?? {}, result.message || "数据库请求失败");
  return result.data as T;
}

export function cloneDatabaseValue<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

export function writableConfig(config: Record<string, unknown>) {
  const { prompt: _prompt, ...value } = config;
  return cloneDatabaseValue(value);
}
