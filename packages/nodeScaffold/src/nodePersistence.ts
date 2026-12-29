import { inject } from "vue";
import type { NodeOutputs } from "./values";

export type DocumentDto = { id: string; nodeId: string; format: "markdown"; content: string; revision: number };
export type PromptToken = { type: "text"; text: string } | { type: "reference"; sourceNodeId: string; sourceHandle: "text" | "image" | "video" | "audio" };
export type ImageInpaintConfig = { sourceNodeId: string; sourceAssetId: string; originalAssetId: string; guideAssetId: string; maskAssetId: string };
export type ImageConfig = {
  model: { providerId: string; modelId: string } | null;
  size: string | null;
  ratio: string | null;
  promptModel: PromptToken[][];
  referenceOrder: { in: string[] };
  inpaint?: ImageInpaintConfig;
};
export type ImageVariation = {
  source: { nodeId: string; outputKey: "image"; assetId: string };
  edgeId: string;
  node: { id: string; type: "remote-imageGenerationNode"; label: string; position: { x: number; y: number }; config: ImageConfig };
};
export type GenerationModel = {
  providerId: string; modelId: string; label: string; configVersion: number; imageSizes: string[]; imageRatios: string[];
  supportsQuery: boolean; supportsCancel: boolean; supportsIdempotency: boolean; supportsRequestLookup: boolean;
  maxReferenceImages: number; referenceMaxBytes: number; referenceMaxDimension: number; referenceMimeTypes: string[];
};
export type VideoMode = "text" | "firstFrame" | "lastFrame" | "firstLastFrame" | "reference" | "mixed";
export type VideoConfig = {
  model: { providerId: string; modelId: string } | null;
  mode: VideoMode;
  duration: number;
  resolution: string;
  ratio: string;
  promptModel: PromptToken[][];
  referenceOrder: { in: string[] };
};
export type VideoGenerationModel = {
  providerId: string; modelId: string; label: string; configVersion: number;
  modes: VideoMode[]; resolutions: string[]; ratios: string[]; minDuration: number; maxDuration: number;
  maxReferenceImages: number; referenceMaxBytes: number; referenceMinDimension: number; referenceMaxDimension: number;
  referenceMinRatio: number; referenceMaxRatio: number; referenceMimeTypes: string[]; maxPromptCharacters: number;
  supportsQuery: boolean; supportsCancel: boolean; supportsIdempotency: boolean; supportsRequestLookup: boolean;
};
export type AudioConfig = {
  model: { providerId: string; modelId: string } | null;
  title: string;
  bpm: number | null;
  length: number;
  seed: string | null;
  promptModel: PromptToken[][];
  lyricsModel: PromptToken[][];
  referenceOrder: { in: string[]; lyrics: string[] };
};
export type AudioGenerationModel = {
  providerId: string; modelId: string; label: string; configVersion: number;
  minDuration: number; maxDuration: number; textMaxBytes: number;
  supportsQuery: boolean; supportsCancel: boolean; supportsIdempotency: boolean; supportsRequestLookup: boolean;
};
export type SpeechConfig = { mode: "speech"; voice: "stella" | "tide" };
export type MusicEdit =
  | { action: "extend"; instruction: string; start: number; length: number }
  | { action: "cover"; instruction: string; strength: number }
  | { action: "replace"; instruction: string; start: number; end: number }
  | { action: "convert"; format: "wav" | "mp3" }
  | { action: "stems" };
export type MusicEditConfig = { mode: "musicEdit"; edit: MusicEdit };
export type SpeechModel = { label: string; configVersion: number; voices: { id: SpeechConfig["voice"]; label: string }[]; maxCharacters: number };
export type GenerationJob = {
  id: string; projectId: string; canvasId: string; nodeId: string;
  status: "queued" | "running" | "waiting" | "cancelling" | "succeeded" | "failed" | "cancelled";
  phase: string; waitReason: string | null; stateVersion: number; stepVersion: number;
  nextAction: string | null; nextRunAt: string | null; providerTaskId: string | null; resultAssetId: string | null;
  progress: number; canCancel: boolean; errorCode: string | null; errorMessage: string | null;
  verificationReason: string | null; recoveryAction: string | null; createdAt: string; updatedAt: string; completedAt: string | null;
  archiveAvailable?: boolean;
  inputVersions: { canvasRevision: number; configRevision: number; modelConfigVersion: number; documentVersions: { documentId: string; revision: number }[] };
};
export type GenerationState = {
  job?: GenerationJob; requestState: "idle" | "sending" | "unknown"; pendingAction?: "submit" | "cancel"; error: string;
};
export type AssetUrl = { url: Promise<string>; release(): void };
export type AssetDto = {
  id: string; projectId: string; mediaType: "image" | "video" | "audio"; sourceJobId: string | null;
  mimeType: string; byteSize: number; sha256: string; width: number | null; height: number | null; createdAt: string;
  duration?: number; videoCodec?: string | null; audioCodec?: string | null; sampleRate?: number | null; channels?: number | null;
};
export type AssetUploadState = {
  status: "idle" | "uploading" | "unknown" | "binding" | "ready";
  error: string;
};
export type AssetOutput = { nodeId: string; label: string; outputKey: string; assetId: string; mimeType: string };
export type SceneRenderSource = { nodeId: string; configRevision: number };
export type DerivationSource = { nodeId: string; outputKey: "image" | "video"; assetId: string } | SceneRenderSource;
export type DerivedImageTarget = { label: string; position: { x: number; y: number }; linkSource?: boolean };
export type DerivedMedia = { nodeId: string; label: string; position: { x: number; y: number }; assetId: string };
export type MediaEdit =
  | { action: "trim"; start: number; end: number }
  | { action: "extractAudio" | "separate" }
  | { action: "clip"; segments: { start: number; end: number }[] }
  | { action: "speed"; speed: number };
export type MediaEditInput = {
  source: { nodeId: string; outputKey: "audio" | "video"; assetId: string };
  edit: MediaEdit;
  targets: Omit<DerivedMedia, "assetId">[];
};
export type ImageDerivationState = {
  id: string; sourceNodeId: string; label: string; completed: number; total: number;
  mediaType: "image" | "video";
  status: "preparing" | "uploading" | "uploadUnknown" | "ready" | "committing" | "commitUnknown" | "conflict" | "failed" | "succeeded";
  error: string; canRetry: boolean; canDiscard: boolean;
};
export type ImageDerivationHost = {
  begin(source: DerivationSource, targets: DerivedImageTarget[], mediaType?: "image" | "video"): string;
  upload(operationId: string, index: number, file: File): Promise<void>;
  commit(operationId: string): Promise<void>;
  retry(operationId: string): Promise<void>;
  discard(operationId: string): void;
  subscribe(operationId: string, receive: (state: ImageDerivationState) => void): () => void;
};
export type DirectorToolCall = { id: string; name: string; args: Record<string, unknown> };
export type DirectorModelInput = {
  configRevision: number; systemPrompt: string; prompt: string;
  references: { nodeId: string; outputKey: "text" | "image" | "video"; identity: string }[];
  tools: { name: string; description: string; parameters: Record<string, unknown> }[];
  exchanges: { call: DirectorToolCall; result: string }[][];
};
export type NodePersistence = {
  mode: "database";
  capabilities: Readonly<{ document: boolean; config: boolean; generation: boolean; assets: boolean }>;
  derivations?: ImageDerivationHost;
  readDocument(nodeId: string): Promise<DocumentDto>;
  saveDocument(nodeId: string, content: string): Promise<DocumentDto>;
  saveConfig(nodeId: string, config: Record<string, unknown>): Promise<void>;
  completeDirectorTurn(nodeId: string, input: DirectorModelInput, signal: AbortSignal): Promise<{ calls: DirectorToolCall[] }>;
  subscribeOutputs(nodeId: string, receive: (outputs: NodeOutputs) => void): () => void;
  listModels(): Promise<GenerationModel[]>;
  createImageVariation?(variation: ImageVariation, inpaint?: { original: File; guide: File; mask: File }, signal?: AbortSignal): Promise<void>;
  listVideoModels(): Promise<VideoGenerationModel[]>;
  listAudioModels(): Promise<AudioGenerationModel[]>;
  listSpeechModels(): Promise<SpeechModel[]>;
  createSpeechNode(sourceId: string, label: string, position: { x: number; y: number }): Promise<void>;
  createMusicEdit?(sourceId: string, label: string, position: { x: number; y: number }, edit: MusicEdit): Promise<void>;
  readGenerationArchive?(jobId: string): Promise<Blob>;
  processMedia?(input: MediaEditInput): Promise<void>;
  submitGeneration(nodeId: string, modelConfigVersion: number): Promise<GenerationJob>;
  getGeneration(jobId: string): Promise<GenerationJob>;
  cancelGeneration(jobId: string, expectedStateVersion: number): Promise<GenerationJob>;
  subscribeGeneration(nodeId: string, receive: (state: GenerationState) => void): () => void;
  retryGeneration(nodeId: string): Promise<GenerationJob>;
  listGenerationResults(nodeId: string): { assetId: string; createdAt: string }[];
  acquireAssetUrl(assetId: string): AssetUrl;
  uploadAsset(nodeId: string, outputKey: string, file: File): Promise<void>;
  retryAssetUpload(nodeId: string): Promise<void>;
  discardAssetUpload(nodeId: string): void;
  subscribeAssetUpload(nodeId: string, receive: (state: AssetUploadState) => void): () => void;
  bindAsset(nodeId: string, outputKey: string, assetId: string): Promise<void>;
  listAssetOutputs(): AssetOutput[];
  renameNode(nodeId: string, label: string): Promise<void>;
  removeNode(nodeId: string): Promise<void>;
  removeEdges(edgeIds: string[]): Promise<void>;
  flush(): Promise<void>;
};

export function useNodePersistence() {
  return inject<NodePersistence | undefined>("nodePersistence", undefined);
}
