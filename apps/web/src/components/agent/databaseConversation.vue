<template>
  <section class="databaseConversation" aria-label="数据库项目对话">
    <agentMenu
      :name="name"
      :history="history"
      :sessionFile="conversationId"
      :loading="busy"
      :databaseMode="true"
      @newChat="newConversation"
      @history="refreshHistory"
      @select="selectConversation"
      @close="emit('close')">
      <template #actions>
        <projectMemory :projectId="projectId" />
        <slot name="menuActions" />
      </template>
    </agentMenu>
    <conversation
      :key="conversationKey"
      :active="active"
      :initialSession="null"
      :disabled="busy || !!parentConversationId || (hasActiveRun && waitKind !== 'question') || !canvasId"
      :databaseSession="databaseSession">
      <template v-if="!parentConversationId" #composerActions>
        <div class="executionControls">
          <el-dropdown trigger="click" placement="top-start" :disabled="controlsDisabled" @command="execution = $event">
            <el-button text size="small" :disabled="controlsDisabled" :aria-label="'执行模式 ' + executionLabel">
              {{ executionLabel }} <icon-chevron-down :size="12" aria-hidden="true" />
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="(label, value) in modeLabels" :key="value" :command="value">{{ label }}</el-dropdown-item>
                <el-dropdown-item v-for="(team, index) in capabilities?.teams" :key="team.name" :command="team.name" :divided="index === 0" :title="team.description">{{ team.label }}</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-popover trigger="click" placement="top-start" :width="220" :showArrow="false">
            <template #reference>
              <el-button text size="small" :disabled="controlsDisabled" aria-label="调用额度">额度</el-button>
            </template>
            <div class="callBudget">
              <div v-for="budget in budgets" :key="budget.label" class="budgetField">
                <span>{{ budget.label }}</span>
                <el-input-number v-model="budget.limit" :min="1" :max="maxCallLimit" :stepStrictly="true" size="small" :disabled="budget.unlimited || controlsDisabled" :aria-label="budget.label" />
                <el-checkbox v-model="budget.unlimited" :disabled="controlsDisabled">不限</el-checkbox>
              </div>
            </div>
          </el-popover>
        </div>
      </template>
      <template #status>
        <div v-if="parentConversationId && run" class="childActions">
          <el-button text size="small" :disabled="busy" @click="selectConversation(parentConversationId)">返回主对话</el-button>
          <el-button text size="small" :loading="downloading" @click="downloadChildSession">下载会话文件</el-button>
        </div>
        <div v-if="run" class="runStatus" role="status">
          <span>{{ statusLabel }}</span>
          <span v-if="runTeam">{{ runTeam.label }}</span>
          <span v-if="run.planning?.mode === 'direct'">直接执行</span>
          <span v-if="run.planning?.mode === 'planned'">按计划执行</span>
          <span>模型 {{ run.modelCalls }}/{{ run.modelLimit ?? '不限' }} · 工具 {{ run.toolCalls }}/{{ run.toolLimit ?? '不限' }}</span>
          <span v-if="run.planning?.subTask">{{ run.planning.subTask.role === 'writer' ? '创作子任务' : '审阅子任务' }}：{{ run.planning.subTask.goal }} · 模型 {{ run.planning.subTask.modelCalls }} · 工具 {{ run.planning.subTask.toolCalls }}</span>
          <span v-if="run.status === 'running' && run.context?.compacting">正在整理上下文</span>
          <span v-else-if="run.context?.summaryCount">历史已摘要 {{ run.context.summaryCount }} 次</span>
          <el-button v-if="canStop && !databaseSession.running" text size="small" :disabled="busy" @click="stop">停止</el-button>
        </div>
        <details v-if="children.length" class="planPanel" open>
          <summary>子会话</summary>
          <ul class="childSessions">
            <li v-for="child in children" :key="child.id">
              <el-button link :disabled="busy" @click="selectConversation(child.conversationId)">{{ child.name }}</el-button>
              <span class="stepStatus">{{ child.error && child.status === "completed" ? "失败" : childStatusLabels[child.status] }}</span>
            </li>
          </ul>
        </details>
        <details v-if="planSteps.length" class="planPanel" aria-label="任务计划">
          <summary>任务计划 · 已完成 {{ completedPlanSteps }}/{{ planSteps.length }} 步</summary>
          <ol>
            <li v-for="step in planSteps" :key="step.stepId" :aria-current="['running', 'waiting', 'paused'].includes(step.status) ? 'step' : undefined">
              <span class="stepStatus">{{ stepStatusLabels[step.status] }}</span>
              <div class="stepContent">
                <span>{{ step.goal }}</span>
                <p>{{ step.completionCondition }}</p>
              </div>
            </li>
          </ol>
        </details>
        <section v-if="databaseSession.waiting && waitKind === 'question'" class="waitPanel" aria-label="等待回答">
          <p>{{ run?.waitQuestion }}</p>
        </section>
        <section v-if="databaseSession.waiting && waitKind === 'generationConfirm'" class="waitPanel" aria-label="确认生成输入">
          <p>{{ run?.waitQuestion }}</p>
          <div v-if="generationPreview" class="generationPreview">
            <p>节点：{{ generationPreview.nodeId }}（{{ generationPreview.nodeType }}）</p>
            <p v-if="generationPreview.finalPrompt">提示词：{{ generationPreview.finalPrompt }}</p>
            <p v-if="generationPreview.soundPrompt">风格：{{ generationPreview.soundPrompt }}</p>
            <p v-if="generationPreview.lyrics">歌词：{{ generationPreview.lyrics }}</p>
            <p>配置：{{ JSON.stringify(generationPreview.config) }}</p>
            <p>参考资源：{{ generationPreview.referenceAssetIds.join('、') || '无' }}</p>
            <p v-if="generationPreview.currentOutput?.assetId">当前输出：{{ generationPreview.currentOutput.assetId }}（成功后会被新产物替换）</p>
            <p>画布版本：{{ generationPreview.canvasRevision }} · 配置版本：{{ generationPreview.configRevision }} · 费用：{{ generationPreview.price }}</p>
            <p>正文版本：{{ JSON.stringify(generationPreview.documentVersions) }}</p>
            <p>本次请求：{{ generationPreview.requestId }}</p>
          </div>
          <el-button type="primary" :disabled="busy" @click="resume(undefined, 'approve')">确认并提交</el-button>
          <el-button :disabled="busy" @click="resume(undefined, 'reject')">不生成</el-button>
        </section>
        <section v-if="databaseSession.waiting && waitKind === 'jobs'" class="waitPanel" aria-label="等待生成任务">
          <p>{{ run?.waitQuestion }}</p>
          <p>任务：{{ run?.waitPayload?.jobIds?.join('、') }}</p>
          <el-button type="primary" :disabled="busy" @click="resume()">查询并继续</el-button>
        </section>
        <section v-if="run?.status === 'paused' && !parentConversationId" class="waitPanel" aria-label="任务已暂停">
          <p>{{ run.error }}</p>
          <div v-if="run.modelLimit !== null || run.toolLimit !== null" class="budgetInputs">
            <label v-if="run.modelLimit !== null">追加模型调用 <el-input-number v-model="extraModelCalls" :min="0" :max="maxCallLimit" :stepStrictly="true" size="small" :disabled="busy" /></label>
            <label v-if="run.toolLimit !== null">追加工具调用 <el-input-number v-model="extraToolCalls" :min="0" :max="maxCallLimit" :stepStrictly="true" size="small" :disabled="busy" /></label>
          </div>
          <el-button type="primary" :disabled="busy" @click="resume()">继续任务</el-button>
        </section>
        <div v-if="error" class="errorMessage" role="alert">{{ error }}</div>
      </template>
    </conversation>
  </section>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, reactive, ref, watch } from "vue";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { databaseRequest, DatabaseError } from "@/lib/databaseApi";
import saveFile from "@/lib/saveFile";
import agentMenu from "./menu.vue";
import conversation from "./conversation.vue";
import projectMemory from "./projectMemory.vue";
import type { AgentHistory, AgentMessage, DatabaseConversationSession } from "./types";
import type { KnowledgeCitation } from "@/lib/databaseKnowledge";
import { databaseMentionInput, snapshotDisplay, uploadDatabaseAttachments, type DatabaseInput, type DatabaseAttachment, type DatabaseMention, type InputSnapshot, type AgentInputCapabilities, type AgentTeam } from "./databaseInputs";

type AgentMode = "direct" | "planned" | "auto";
type Conversation = { id: string; projectId: string; name: string; updatedAt: string };
type StepStatus = "pending" | "running" | "completed" | "waiting" | "paused" | "cancelled";
type Planning = {
  team?: AgentTeam["name"] | null;
  delegationCount?: number;
  subTask?: { callId: string; role: "writer" | "reviewer"; goal: string; status: string; modelCalls: number; toolCalls: number } | null;
  mode: "direct" | "planned";
  steps: { stepId: string; goal: string; completionCondition: string; status: StepStatus }[];
};
type Run = {
  id: string; conversationId: string; canvasId: string;
  status: "accepted" | "running" | "waiting" | "paused" | "completed" | "cancelled";
  modelCalls: number; toolCalls: number; modelLimit: number | null; toolLimit: number | null;
  waitId: string | null; waitQuestion: string | null; error: string | null;
  waitPayload: { kind: "question" | "generationConfirm" | "jobs"; jobIds?: string[]; preview?: GenerationPreview } | null;
  planning: Planning | null;
  context: { summaryCount: number; throughId: string; estimatedInput: number; inputBudget: number; compacting?: boolean; recoveryCount?: number } | null;
};
type ChildRun = Pick<Run, "id" | "conversationId" | "status" | "error"> & { name: string };
type GenerationPreview = {
  nodeId: string; nodeType: string; finalPrompt?: string; soundPrompt?: string; lyrics?: string;
  config: Record<string, unknown>; referenceAssetIds: string[];
  canvasRevision: number; configRevision: number; price: string;
  currentOutput: { assetId?: string | null } | null;
  documentVersions: { documentId: string; revision: number }[]; requestId: string;
};
type Message = {
  id: string; role: "user" | "assistant" | "tool"; content: string;
  toolName: string | null; toolArgs: Record<string, unknown> | null; toolCallId: string | null;
  inputSnapshot: InputSnapshot | null;
  citations: KnowledgeCitation[];
};
type PendingSend = { requestId: string; mode: AgentMode; team?: AgentTeam["name"]; modelLimit: number | null; toolLimit: number | null; canvasId: string; prompt: string; attachments: DatabaseAttachment[]; mentions: DatabaseMention[] };
type PendingResume = { requestId: string; waitId: string | null; answer: string | null; decision: "approve" | "reject" | null; extraModelCalls: number; extraToolCalls: number };

const props = defineProps<{ active: boolean; projectId: string; canvasId: string; flushCanvas?: () => Promise<void> }>();
const emit = defineEmits<{ close: [] }>();
const conversations = ref<Conversation[]>([]);
const conversationId = ref("");
const conversationKey = ref(0);
const messages = ref<Message[]>([]);
const run = ref<Run | null>(null);
const planSteps = computed(() => run.value?.planning?.steps ?? []);
const completedPlanSteps = computed(() => planSteps.value.filter(step => step.status === "completed").length);
const children = ref<ChildRun[]>([]);
const parentConversationId = ref("");
const childName = ref("");
const downloading = ref(false);
const liveText = ref("");
const error = ref("");
const busy = ref(false);
const initialized = ref(false);
const maxCallLimit = 500;
const modeLabels: Record<AgentMode, string> = { direct: "直接", planned: "计划", auto: "自动" };
const execution = ref<AgentMode | AgentTeam["name"]>("auto");
const modelBudget = reactive({ label: "模型调用", limit: 50, unlimited: false });
const toolBudget = reactive({ label: "工具调用", limit: 50, unlimited: false });
const budgets = [modelBudget, toolBudget];
const extraModelCalls = ref(0);
const extraToolCalls = ref(0);
const pendingSend = ref<PendingSend>();
const pendingResume = ref<PendingResume>();
const controlsDisabled = computed(() => busy.value || hasActiveRun.value || !!pendingSend.value);
const capabilities = ref<AgentInputCapabilities>();
const selectedTeam = computed(() => capabilities.value?.teams?.find(team => team.name === execution.value));
const executionMode = computed<AgentMode>(() => execution.value === "storyboardTeam" ? "planned" : execution.value);
const executionLabel = computed(() => selectedTeam.value?.label ?? modeLabels[executionMode.value]);
const runTeam = computed(() => capabilities.value?.teams?.find(team => team.name === run.value?.planning?.team));
const lifetime = new AbortController();
const stepStatusLabels: Record<StepStatus, string> = {
  pending: "待执行", running: "执行中", completed: "已完成", waiting: "等待中", paused: "已暂停", cancelled: "已停止",
};
const childStatusLabels: Record<Run["status"], string> = { ...stepStatusLabels, accepted: "已受理" };
const name = computed(() => childName.value || conversations.value.find(item => item.id === conversationId.value)?.name || "新对话");
const history = computed<AgentHistory[]>(() => conversations.value.map(item => ({
  file: item.id, name: item.name, modified: item.updatedAt, messageCount: 0,
})));
let pendingConversationId: string | undefined;
let stream: AbortController | undefined;

const hasActiveRun = computed(() => !!run.value && ["accepted", "running", "waiting", "paused"].includes(run.value.status));
const canStop = computed(() => !parentConversationId.value && !!run.value && !["completed", "cancelled"].includes(run.value.status));
const waitKind = computed(() => run.value?.waitPayload?.kind ?? "question");
const generationPreview = computed(() => run.value?.waitPayload?.preview);
const statusLabel = computed(() => {
  switch (run.value?.status) {
    case "accepted": return "已受理";
    case "running": return "正在执行";
    case "waiting":
      if (waitKind.value === "generationConfirm") return "等待生成确认";
      if (waitKind.value === "jobs") return "等待生成任务";
      return "等待回答";
    case "paused": return "已暂停";
    case "completed": return parentConversationId.value && run.value.error ? "失败" : "已完成";
    case "cancelled": return "已停止";
    default: return "";
  }
});
// 数据库消息转换为原会话组件的消息结构，界面和输入框共用一份实现。
const displayedMessages = computed<AgentMessage[]>(() => {
  const calls = new Map<string, Message>();
  const items: AgentMessage[] = [];
  for (const message of messages.value) {
    if (message.role === "assistant" && message.toolCallId) calls.set(message.toolCallId, message);
    if (message.role === "tool" && message.toolCallId) {
      const request = calls.get(message.toolCallId);
      let failed = false;
      let citations: KnowledgeCitation[] = [];
      try {
        const result = JSON.parse(message.content) as Record<string, unknown>;
        failed = typeof result.error === "string";
        if (!failed && message.toolName === "researchKnowledge" && Array.isArray(result.evidence)) {
          citations = result.evidence as KnowledgeCitation[];
        } else if (!failed && typeof result.retrievalId === "string") {
          if (message.toolName === "searchKnowledge" && Array.isArray(result.evidence)) {
            citations = result.evidence.map(item => ({ ...item, retrievalId: result.retrievalId })) as KnowledgeCitation[];
          } else if (message.toolName === "readKnowledge" && typeof result.evidenceId === "string") {
            citations = [result as KnowledgeCitation];
          }
        }
      } catch { /* 非 JSON 结果按原文展示。 */ }
      items.push({
        id: message.id, role: "assistant", content: "", citations,
        parts: [{ id: message.toolCallId, type: "tool", tool: {
          id: message.toolCallId, name: message.toolName || request?.toolName || "工具",
          args: request?.toolArgs || undefined, result: message.content,
          status: failed ? "error" : "success",
        } }],
      });
      continue;
    }
    if ((!message.content && !message.inputSnapshot?.references.length) || message.role === "tool") continue;
    const item: AgentMessage = { id: message.id, role: message.role, content: message.content, citations: message.citations };
    if (message.inputSnapshot) Object.assign(item, snapshotDisplay(props.projectId, message.inputSnapshot));
    if (message.role === "assistant") item.parts = [{ id: message.id, type: "text", content: message.content }];
    items.push(item);
  }
  if (run.value && ["accepted", "running"].includes(run.value.status)) {
    items.push({
      id: `live${run.value.id}`, role: "assistant", content: liveText.value, streaming: true,
      parts: [{ id: "liveText", type: "text", content: liveText.value }],
    });
  }
  return items;
});
const databaseContextUsage = computed<DatabaseConversationSession["contextUsage"]>(() => {
  const context = run.value?.context;
  if (!context || context.inputBudget <= 0) return;
  return {
    tokens: context.estimatedInput,
    contextWindow: context.inputBudget,
    percent: context.estimatedInput / context.inputBudget * 100,
  };
});
const databaseSession = computed<DatabaseConversationSession>(() => ({
  projectId: props.projectId,
  canvasId: props.canvasId,
  ready: initialized.value && !!props.canvasId,
  capabilities: capabilities.value,
  contextUsage: databaseContextUsage.value,
  messages: displayedMessages.value,
  running: !parentConversationId.value && !!run.value && ["accepted", "running"].includes(run.value.status),
  waiting: run.value?.status === "waiting",
  submitting: busy.value,
  send: submit,
  stop,
}));

async function refreshHistory() {
  try { await loadConversations(false); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "读取对话失败"; }
}

async function selectConversation(id: string) {
  if (busy.value || id === conversationId.value) return;
  conversationId.value = id;
  conversationKey.value++;
  messages.value = [];
  run.value = null;
  children.value = [];
  parentConversationId.value = "";
  childName.value = "";
  error.value = "";
  pendingSend.value = undefined;
  pendingResume.value = undefined;
  extraModelCalls.value = 0;
  extraToolCalls.value = 0;
  busy.value = true;
  try { await loadConversation(true); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "读取对话失败"; }
  finally { busy.value = false; }
}

function submit(input: DatabaseInput) {
  if (parentConversationId.value) return Promise.resolve(false);
  if (run.value?.status === "waiting") {
    if (input.attachments.length || input.mentions.length) {
      error.value = "等待中的回答只支持文本；补充资料须先停止本轮再发送";
      return Promise.resolve(false);
    }
    return resume(input.prompt);
  }
  return send(input);
}

async function loadConversations(openConversation = true) {
  const data = await databaseRequest<{ conversations: Conversation[] }>(`/projects/${props.projectId}/agentConversations`);
  conversations.value = data.conversations;
  if (!openConversation) return;
  if (!conversations.value.some(item => item.id === conversationId.value)) {
    conversationId.value = conversations.value[0]?.id ?? "";
  }
  await loadConversation(true);
}

async function loadConversation(restoreTeam = false) {
  stream?.abort();
  liveText.value = "";
  const id = conversationId.value;
  if (!id) {
    messages.value = [];
    run.value = null;
    return;
  }
  const data = await databaseRequest<{
    conversation: Conversation; messages: Message[]; run: Run | null;
    children?: ChildRun[]; parentConversationId?: string | null;
  }>(
    `/projects/${props.projectId}/agentConversations/${id}`,
  );
  if (id !== conversationId.value) return;
  messages.value = data.messages;
  run.value = data.run;
  if (restoreTeam) execution.value = data.run?.planning?.team ?? (execution.value === "storyboardTeam" ? "auto" : execution.value);
  children.value = data.children ?? [];
  parentConversationId.value = data.parentConversationId ?? "";
  childName.value = parentConversationId.value ? data.conversation.name : "";
  if (props.active && run.value && ["accepted", "running"].includes(run.value.status)) void listen(run.value.id);
}

function newConversation() {
  if (busy.value) return;
  stream?.abort();
  conversationId.value = "";
  if (execution.value === "storyboardTeam") execution.value = "auto";
  messages.value = [];
  run.value = null;
  children.value = [];
  parentConversationId.value = "";
  childName.value = "";
  liveText.value = "";
  conversationKey.value++;
  error.value = "";
  pendingSend.value = undefined;
  pendingResume.value = undefined;
  extraModelCalls.value = 0;
  extraToolCalls.value = 0;
  pendingConversationId = undefined;
}

async function ensureConversation() {
  if (conversationId.value) return conversationId.value;
  pendingConversationId ??= crypto.randomUUID();
  const data = await databaseRequest<{ conversation: Conversation }>(
    `/projects/${props.projectId}/agentConversations`, "POST", { conversationId: pendingConversationId },
  );
  conversationId.value = data.conversation.id;
  pendingConversationId = undefined;
  conversations.value.unshift(data.conversation);
  return conversationId.value;
}

async function send(input: DatabaseInput): Promise<boolean> {
  if (busy.value || hasActiveRun.value) return false;
  const projectId = props.projectId;
  const canvasId = props.canvasId;
  const prompt = input.prompt;
  let accepted = false;
  busy.value = true;
  error.value = "";
  try {
    await props.flushCanvas?.();
    lifetime.signal.throwIfAborted();
    const attachments = await uploadDatabaseAttachments(projectId, input.attachments, lifetime.signal);
    const mentions = input.mentions.map(mention => databaseMentionInput(projectId, mention));
    const content = { canvasId, prompt, attachments, mentions };
    if (pendingSend.value) {
      const previous = {
        canvasId: pendingSend.value.canvasId, prompt: pendingSend.value.prompt,
        attachments: pendingSend.value.attachments, mentions: pendingSend.value.mentions,
      };
      if (JSON.stringify(previous) !== JSON.stringify(content)) throw new Error("上一条发送结果尚未确认，请保留原内容重试后再修改消息");
    }
    const id = await ensureConversation();
    pendingSend.value ??= {
      requestId: crypto.randomUUID(), ...content, mode: executionMode.value, team: selectedTeam.value?.name,
      modelLimit: modelBudget.unlimited ? null : modelBudget.limit ?? 50,
      toolLimit: toolBudget.unlimited ? null : toolBudget.limit ?? 50,
    };
    const data = await databaseRequest<{ run: Run }>(
      `/projects/${projectId}/agentConversations/${id}/runs`, "POST", pendingSend.value, lifetime.signal,
    );
    run.value = data.run;
    pendingSend.value = undefined;
    accepted = true;
    await loadConversations();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "发送失败，请用原请求核实";
    if (cause instanceof DatabaseError && cause.status < 500) pendingSend.value = undefined;
  } finally {
    busy.value = false;
  }
  return accepted;
}

async function resume(answer?: string, decision?: "approve" | "reject"): Promise<boolean> {
  if (!run.value || busy.value) return false;
  let accepted = false;
  busy.value = true;
  error.value = "";
  try {
    if (run.value.status === "waiting" && waitKind.value === "generationConfirm") {
      await props.flushCanvas?.();
    }
    pendingResume.value ??= {
      requestId: crypto.randomUUID(), waitId: run.value.waitId,
      answer: run.value.status === "waiting" && waitKind.value === "question" ? answer?.trim() || null : null,
      decision: run.value.status === "waiting" && waitKind.value === "generationConfirm" ? decision ?? null : null,
      extraModelCalls: extraModelCalls.value ?? 0, extraToolCalls: extraToolCalls.value ?? 0,
    };
    const data = await databaseRequest<{ run: Run }>(
      `/projects/${props.projectId}/agentRuns/${run.value.id}/resume`, "POST", pendingResume.value,
    );
    run.value = data.run;
    pendingResume.value = undefined;
    accepted = true;
    extraModelCalls.value = 0;
    extraToolCalls.value = 0;
    await loadConversation();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "继续失败，请用原请求核实";
    if (cause instanceof DatabaseError && cause.status < 500) pendingResume.value = undefined;
  } finally {
    busy.value = false;
  }
  return accepted;
}

async function stop() {
  if (!run.value || busy.value || parentConversationId.value) return;
  busy.value = true;
  error.value = "";
  try {
    await databaseRequest(`/projects/${props.projectId}/agentRuns/${run.value.id}/stop`, "POST");
    await loadConversation();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "停止失败";
  } finally {
    busy.value = false;
  }
}

async function downloadChildSession() {
  if (!run.value || !parentConversationId.value || downloading.value) return;
  const projectId = props.projectId;
  const { id, conversationId: fileId } = run.value;
  downloading.value = true;
  error.value = "";
  try {
    await saveFile(async () => {
      const response = await fetch(`/api/v2/projects/${projectId}/agentRuns/${id}/sessionFile`, {
        headers: { "x-toonflow-workspace": "1" }, signal: lifetime.signal,
      });
      if (!response.ok) throw new Error("读取子会话文件失败");
      return response.blob();
    }, `${fileId}.jsonl`);
  } catch (cause) {
    if (run.value?.id === id) error.value = cause instanceof Error ? cause.message : "下载子会话文件失败";
  } finally {
    downloading.value = false;
  }
}

async function listen(runId: string) {
  stream?.abort();
  const controller = new AbortController();
  stream = controller;
  try {
    const response = await fetch(`/api/v2/projects/${props.projectId}/agentRuns/${runId}/events`, {
      headers: { "x-toonflow-workspace": "1" }, signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new Error("对话事件连接失败");
    const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
    try {
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done || controller.signal.aborted || stream !== controller || run.value?.id !== runId) break;
        const event = JSON.parse(value.data) as {
          type: "delta" | "state" | "modelStart" | "progress" | "child";
          text?: string; status?: string; run?: Run;
          planning?: Planning; modelCalls?: number; toolCalls?: number;
          context?: Run["context"];
          child?: ChildRun;
          children?: ChildRun[];
        };
        if (event.type === "modelStart") liveText.value = "";
        if (event.type === "delta") liveText.value += event.text ?? "";
        if (event.children) children.value = event.children;
        if (event.type === "child" && event.child) {
          const index = children.value.findIndex(item => item.id === event.child?.id);
          if (index < 0) children.value.push(event.child);
          else children.value[index] = event.child;
        }
        if (event.type === "progress" && run.value?.id === runId) {
          if (event.planning) run.value.planning = event.planning;
          if (event.context) run.value.context = event.context;
          if (event.modelCalls !== undefined) run.value.modelCalls = event.modelCalls;
          if (event.toolCalls !== undefined) run.value.toolCalls = event.toolCalls;
        }
        const status = event.status ?? event.run?.status;
        if (event.type === "state" && status && !["running", "accepted"].includes(status)) {
          await loadConversation();
          break;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch (cause) {
    if (!controller.signal.aborted) {
      error.value = cause instanceof Error ? cause.message : "事件连接失败";
    }
  }
  if (!controller.signal.aborted && props.active && run.value?.id === runId && ["accepted", "running"].includes(run.value.status)) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (!controller.signal.aborted) await loadConversation().catch(() => {});
  }
}

watch(() => props.active, async active => {
  if (!active) {
    stream?.abort();
    return;
  }
  try {
    capabilities.value = await databaseRequest<AgentInputCapabilities>("/agentCapabilities", "GET", undefined, lifetime.signal);
    if (initialized.value) await loadConversation();
    else {
      await loadConversations();
      initialized.value = true;
    }
  }
  catch (cause) { error.value = cause instanceof Error ? cause.message : "读取对话失败"; }
}, { immediate: true });
onScopeDispose(() => { lifetime.abort(); stream?.abort(); });
</script>

<style scoped lang="scss">
.databaseConversation {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  padding-bottom: 8px;
  box-sizing: border-box;
  background: var(--el-bg-color);
  border-radius: inherit;
  font-size: 13px;
  .executionControls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    margin-inline-end: auto;
    gap: 2px;

    :deep(.el-button) { margin: 0; padding-inline: 5px; }
  }
  .childActions { padding: 4px 12px; }
  .runStatus {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
  }
  .waitPanel {
    max-height: 35vh;
    overflow: auto;
    padding: 8px 12px;
    p { margin: 0 0 8px; white-space: pre-wrap; }
    .budgetInputs {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 8px;
      .el-input-number { width: 82px; }
    }
  }
  .planPanel {
    max-height: 140px;
    flex-shrink: 0;
    overflow: auto;
    padding: 8px 12px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    summary { cursor: pointer; }
    ol { margin: 8px 0 0; padding-left: 20px; }
    .childSessions { margin: 8px 0 0; padding-left: 20px; }
    li {
      padding: 4px 0;
      .stepStatus { margin-right: 8px; color: var(--el-text-color-secondary); }
      .stepContent {
        display: inline;
        p { margin: 4px 0; color: var(--el-text-color-secondary); font-size: 12px; }
      }
      &[aria-current="step"] { color: var(--el-color-primary); }
    }
  }
  .errorMessage { padding: 8px 12px; color: var(--el-color-danger); }
}

.callBudget {
  display: grid;
  gap: 8px;
  .budgetField {
    display: grid;
    grid-template-columns: 1fr 82px auto;
    gap: 6px;
    align-items: center;
    white-space: nowrap;
    .el-input-number { width: 82px; }
    .el-checkbox { margin: 0; }
  }
}
</style>
