import { DatabaseError } from "./databaseApi";

type PdfPoint = { page: number; block: number; character: number };
type WordPoint = { paragraph: number; character: number } | { table: number; row: number; column: number; character: number };
type SourceRange = { format: "pdf"; start: PdfPoint; end: PdfPoint } | { format: "docx"; start: WordPoint; end: WordPoint };
export type KnowledgeLocator = {
  start: number; end: number; lineStart: number; lineEnd: number; headingPath: string[]; source?: SourceRange;
};
export type KnowledgeWarningLocation = {
  page?: number; paragraph?: number; table?: number; row?: number; column?: number; afterParagraph?: number; afterTable?: number;
};
type KnowledgeParseWarning = { code: string; message: string; count: number; locations: KnowledgeWarningLocation[] };
type KnowledgeParseReport = {
  coverage?: { pages?: number; pagesWithText?: number; paragraphs?: number; tables?: number; indexedTables?: number; blocks: number };
  warnings?: KnowledgeParseWarning[]; scopeId?: string; confirmed?: boolean;
};
export type KnowledgeCitation = {
  retrievalId: string; evidenceId: string; documentId: string; versionId: string; chunkId: string;
  title: string; versionNumber: number; locator: KnowledgeLocator;
};
export type KnowledgeEvidence = KnowledgeCitation & { content: string; isCurrent?: boolean; availability?: "available" | "disabled" };
export type KnowledgeVersion = {
  id: string; documentId: string; name: string; versionNumber: number;
  status: "pending" | "running" | "needsReview" | "ready" | "failed" | "interrupted" | "cancelled";
  phase: string; progress: number; chunkCount: number; error: string | null;
  channels: string[]; embeddingConfig: Record<string, unknown> | null; embeddedChunkCount: number;
  parseReport?: KnowledgeParseReport;
};

export function formatKnowledgePosition(point: KnowledgeWarningLocation): string {
  if (point.page !== undefined) return `第 ${point.page} 页`;
  if (point.paragraph !== undefined) return `第 ${point.paragraph} 段`;
  if (point.table !== undefined) {
    const row = point.row === undefined ? "" : ` · 第 ${point.row} 行`;
    const column = point.column === undefined ? "" : `第 ${point.column} 列`;
    return `表 ${point.table}${row}${column}`;
  }
  const after = [point.afterParagraph && `第 ${point.afterParagraph} 段`, point.afterTable && `表 ${point.afterTable}`].filter(Boolean);
  return after.length ? `在${after.join("或")}之后的正文对象` : "正文开头";
}

export function formatKnowledgeLocator(locator: KnowledgeLocator): string {
  const source = locator.source;
  if (!source) return `第 ${locator.lineStart}～${locator.lineEnd} 行`;
  const start = formatKnowledgePosition(source.start);
  const end = formatKnowledgePosition(source.end);
  if (source.format === "pdf" && source.start.page === source.end.page) {
    const blocks = source.start.block === source.end.block ? source.start.block : `${source.start.block}～${source.end.block}`;
    return `${start} · 块 ${blocks}`;
  }
  return start === end ? start : `${start} 至 ${end}`;
}
export type KnowledgeDocument = {
  id: string; title: string; disabledAt: string | null; latestVersionId: string; activeVersionId: string | null;
  latestVersion: KnowledgeVersion; activeVersion: KnowledgeVersion | null;
};
export type KnowledgeSource = { sourceType: "attachment" | "nodeDocument"; sourceId: string; name: string; expectedRevision?: number };
export type KnowledgePage = {
  versionId: string; title: string; versionNumber: number; content: string; offset: number; end: number;
  nextOffset: number | null; totalCharacters: number; locator: KnowledgeLocator; isCurrent: boolean; availability: string;
};

export type KnowledgeSearchMode = "hybrid" | "bm25" | "dense" | "exact";
export type KnowledgeContextMode = "chunk" | "neighbor" | "parent";
export type KnowledgeMatch = { rank: number; score: number };
export type KnowledgeCandidate = {
  chunkId: string; rank: number; score: number; matches: Partial<Record<"bm25" | "dense" | "exact", KnowledgeMatch>>;
  title: string; versionId: string; locator: KnowledgeLocator; preview: string;
  retrievalRank?: number; rerankScore?: number;
};
export type KnowledgeSearch = {
  retrievalId: string; query: string; mode?: KnowledgeSearchMode; knowledgeRevision: number;
  channels: string[]; coverage?: { documentCount: number; denseDocumentCount: number };
  evidence: (Omit<KnowledgeEvidence, "retrievalId"> & { rank?: number; contextKind?: Exclude<KnowledgeContextMode, "chunk">; matchedChunkIds?: string[] })[];
  reranked?: boolean;
  contextMode?: KnowledgeContextMode;
  elapsedMs: number; omittedCount: number; degradedReasons: string[];
  details?: {
    normalizedQuery: string; timings: Record<string, number>;
    usage: { requests?: number; inputTokens?: number | null };
    config: { rrfConstant: number; candidateLimit: number };
    evidenceBytes?: number;
    rerank?: {
      model: string; candidateCount: number; status: "applied" | "skipped" | "fallback";
      reason?: string; usage?: { requests: number; inputTokens: number | null };
    };
    versionManifest: { documentId: string; versionId: string; name: string; versionNumber: number }[];
    candidates: KnowledgeCandidate[];
  };
};

export async function uploadKnowledge(projectId: string, file: File, requestId: string, signal: AbortSignal, document?: { id: string; latestVersionId: string }) {
  const form = new FormData();
  form.set("requestId", requestId);
  form.set("file", file);
  if (document) form.set("expectedVersionId", document.latestVersionId);
  const path = document ? `documents/${document.id}/versions` : "documents";
  const response = await fetch(`/api/v2/projects/${projectId}/knowledge/${path}`, {
    method: "POST", headers: { "x-toonflow-workspace": "1" }, body: form,
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  const body = await response.json();
  if (!response.ok || body.code !== 200) throw new DatabaseError(response.status, body.data ?? {}, body.message || "资料上传失败");
  return body.data as { version: KnowledgeVersion };
}
