import type { AgentToolCall, AgentStats, AgentContext, AgentSubAgent, AgentMention as FileAgentMention } from "@toonflow/server/agent/types";
import type { DatabaseInput, AgentInputCapabilities } from "./databaseInputs";
import type { KnowledgeCitation } from "@/lib/databaseKnowledge";

export type AgentAttachment = {
  name: string; path: string; mimeType: string; file?: File;
  database?: { projectId: string; requestId: string; assetId?: string; attachmentId?: string };
};
export type AgentMention = FileAgentMention & {
  database?: { projectId: string; canvasId: string; nodeId: string; outputKey?: string };
};

export type AgentMessagePart =
  | { id: string; type: "text"; content: string }
  | { id: string; type: "thinking"; content: string; collapsed?: boolean; duration?: number }
  | { id: string; type: "tool"; tool: AgentToolCall; collapsed?: boolean };

export type AgentMessage = {
  id: string;
  entryId?: string;
  replyTo?: string;
  role: "user" | "assistant";
  content: string;
  attachments?: AgentAttachment[];
  citations?: KnowledgeCitation[];
  mentions?: AgentMention[];
  parts?: AgentMessagePart[];
  streaming?: boolean;
  error?: string;
  report?: { file: string; name: string };
};

export type AgentHistory = { file: string; name: string; modified: string; messageCount: number };

export type AgentSkillOption = { name: string; description: string };

export type DatabaseConversationSession = {
  projectId: string;
  canvasId: string;
  ready: boolean;
  capabilities?: AgentInputCapabilities;
  contextUsage?: AgentContext;
  messages: AgentMessage[];
  running: boolean;
  waiting: boolean;
  submitting: boolean;
  send: (input: DatabaseInput) => Promise<boolean>;
  stop: () => Promise<void>;
};

export type AgentConversation = {
  file: string;
  name: string;
  messages: AgentMessage[];
  providerId?: string;
  modelId?: string;
  thinkingLevel?: string;
  stats?: AgentStats;
  contextUsage?: AgentContext;
  parentFile?: string;
  subAgents?: AgentSubAgent[];
  running?: boolean;
};
