<template>
  <el-button text circle aria-label="项目记忆" title="项目记忆" @click="open"><icon-brain :size="16" aria-hidden="true" /></el-button>
  <el-dialog v-model="visible" title="项目记忆" width="min(680px, calc(100vw - 32px))" alignCenter appendToBody>
    <template #header="{ titleId, titleClass }">
      <div class="memoryHeading">
        <span class="headingIcon"><icon-brain :size="22" aria-hidden="true" /></span>
        <div>
          <h2 :id="titleId" :class="titleClass">项目记忆</h2>
          <p>用 Markdown 编辑 Agent 在本项目后续对话中沿用的约定。</p>
        </div>
      </div>
    </template>
    <section class="projectMemory" aria-label="项目长期记忆" :aria-busy="loading">
      <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
      <p v-if="loading && !memory" role="status">正在读取项目记忆…</p>
      <div v-if="memory" class="memorySetting">
        <span>启用项目记忆</span>
        <el-switch :modelValue="memory.enabled" :loading="setting" :disabled="loading || saving || !!pending" aria-label="启用项目记忆" @change="setEnabled($event === true)" />
      </div>
      <template v-if="memory">
        <div class="memoryToolbar">
          <el-radio-group v-model="view" size="small" aria-label="记忆视图">
            <el-radio-button value="editor">Markdown</el-radio-button>
            <el-radio-button value="active">生效条目 {{ memory.entries.length }}</el-radio-button>
            <el-radio-button value="archived">已归档 {{ memory.archived.length }}</el-radio-button>
          </el-radio-group>
          <span :class="{ overLimit: draftBytes > memory.maxBytes }">{{ draftBytes.toLocaleString() }} / {{ memory.maxBytes.toLocaleString() }} 字节</span>
        </div>
        <el-progress :percentage="Math.min(100, draftBytes * 100 / memory.maxBytes)" :strokeWidth="4" :showText="false"
          :status="draftBytes > memory.maxBytes ? 'exception' : draftBytes >= memory.maxBytes * 0.8 ? 'warning' : undefined" />
        <p v-if="memory.archiveCandidates.length && view !== 'archived' && !dirty" class="memoryNote">
          容量已达八成，建议先核对低频普通条目。归档后可恢复，重要条目受保护。
        </p>
        <template v-if="view === 'editor'">
          <el-input v-model="draft" type="textarea" :rows="12" resize="vertical" :disabled="saving || !!pending" aria-label="项目记忆 Markdown" />
          <p class="memoryNote">用列表项或空行分隔约定。手动改写条目后，旧出处将失效。</p>
        </template>
        <template v-else>
          <p v-if="dirty" class="memoryNote">这里显示已保存版本。请先保存或撤销正文修改，再管理条目。</p>
          <p v-if="entries.length" class="memoryNote">使用次数按 Agent 主动回读单条记忆的任务数统计。同一任务只计一次，自动载入不计。</p>
          <p v-if="!entries.length" class="memoryNote">{{ view === "active" ? "暂无生效条目" : "暂无归档条目" }}</p>
          <article v-for="item in entries" :key="memory.revision + item.memoryId" class="memoryEntry">
            <div class="entryHeading">
              <el-tag v-if="item.importance === 'important'" size="small" type="primary">重要</el-tag>
              <el-tag v-if="memory.archiveCandidates.includes(item.memoryId)" size="small" type="warning">建议整理</el-tag>
              <span v-if="item.heading.length">{{ item.heading.join(" / ") }}</span>
            </div>
            <p class="entryText">{{ item.text }}</p>
            <div class="entryMeta">
              <span>使用 {{ item.useCount }} 次</span>
              <span v-if="item.lastUsedAt">最近 {{ formatTime(item.lastUsedAt) }}</span>
              <span v-if="item.archivedAt">归档于 {{ formatTime(item.archivedAt) }}</span>
              <span v-else-if="item.sourceStatus !== 'linked'">{{ item.sourceStatus === "manual" ? "无会话出处" : "出处待核实" }}</span>
            </div>
            <div class="entryActions">
              <template v-if="view === 'active'">
                <el-button v-if="item.sourceStatus === 'linked'" link type="primary" :loading="reading === item.memoryId"
                  :aria-expanded="sourceId === item.memoryId" @click="showSource(item)">{{ sourceId === item.memoryId ? "收起原话" : "查看原话" }}</el-button>
                <el-button link :disabled="entryDisabled" @click="updateEntry(item, item.importance === 'important' ? 'normal' : 'important')">
                  {{ item.importance === "important" ? "取消重要" : "设为重要" }}
                </el-button>
                <el-popconfirm v-if="item.importance !== 'important'" title="归档后这条约定将不再生效，确认归档？" confirmButtonText="确认归档" cancelButtonText="取消" @confirm="updateEntry(item, 'archive')">
                  <template #reference><el-button link :disabled="entryDisabled">归档</el-button></template>
                </el-popconfirm>
              </template>
              <el-button v-else link type="primary" :disabled="entryDisabled" @click="updateEntry(item, 'restore')">恢复到正文</el-button>
            </div>
            <div v-if="source && sourceId === item.memoryId" class="entrySource">
              <p class="entryText">{{ source.status === "linked" ? source.content : "原始消息已不可用" }}</p>
              <p v-if="source.assetIds?.length">关联素材 {{ source.assetIds.join("、") }}</p>
              <p v-if="source.missingAssetCount">{{ source.missingAssetCount }} 份原素材已不可用</p>
            </div>
          </article>
        </template>
      </template>
      <div v-if="latest" class="memoryConflict">
        <p role="status">文档已更新，草稿已保留。请对照当前版本合并后再保存。</p>
        <el-input :modelValue="latest.content" type="textarea" :rows="5" readonly aria-label="当前版本的项目记忆 Markdown" />
        <el-button @click="reviewLatest">已核对当前版本，保留草稿</el-button>
      </div>
    </section>
    <template #footer>
      <div class="memoryFooter">
        <span role="status">{{ dirty ? '未保存的修改' : '' }}</span>
        <el-button :icon="IconRefresh" :loading="loading" :disabled="saving || !!pending" @click="load">重新读取</el-button>
        <el-button v-if="pending" type="warning" :loading="saving" @click="sendPending">核实原保存请求</el-button>
        <template v-else-if="view === 'editor'">
          <el-popconfirm v-if="dirty" title="撤销未保存的正文修改？" confirmButtonText="撤销" cancelButtonText="取消" @confirm="discard">
            <template #reference><el-button :disabled="loading || saving">撤销草稿</el-button></template>
          </el-popconfirm>
          <el-button type="primary" :icon="IconDeviceFloppy" :loading="saving" :disabled="!dirty || loading || !!latest || setting || draftBytes > (memory?.maxBytes ?? 0)" @click="save">保存修改</el-button>
        </template>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { IconDeviceFloppy, IconRefresh } from "@tabler/icons-vue";
import { databaseRequest, DatabaseError } from "@/lib/databaseApi";

type MemoryEntry = {
  memoryId: string;
  text: string;
  heading: string[];
  importance: "normal" | "important";
  sourceStatus: "manual" | "linked" | "unverified";
  useCount: number;
  lastUsedAt: string | null;
  archivedAt?: string;
};
type ProjectMemory = {
  revision: string;
  content: string;
  enabled: boolean;
  entries: MemoryEntry[];
  archived: MemoryEntry[];
  archiveCandidates: string[];
  maxBytes: number;
};
type EntryAction = "normal" | "important" | "archive" | "restore";
type MemoryCommand = { commandId: string; expectedRevision: string } & (
  { content: string } | { action: EntryAction; memoryId: string; confirmed: boolean }
);
type MemorySource = { status: string; content?: string; assetIds?: string[]; missingAssetCount?: number };

const props = defineProps<{ projectId: string }>();
const visible = ref(false);
const loading = ref(false);
const saving = ref(false);
const setting = ref(false);
const error = ref("");
const memory = ref<ProjectMemory>();
const draft = ref("");
const latest = ref<ProjectMemory>();
const pending = ref<MemoryCommand>();
const dirty = computed(() => !!memory.value && draft.value !== memory.value.content);
const view = ref<"editor" | "active" | "archived">("editor");
const reading = ref("");
const sourceId = ref("");
const source = ref<MemorySource>();
const draftBytes = computed(() => new TextEncoder().encode(draft.value).byteLength);
const entryDisabled = computed(() => dirty.value || saving.value || loading.value || setting.value || !!pending.value || !!latest.value);
const entries = computed(() => {
  const current = memory.value;
  if (!current) return [];
  if (view.value === "archived") return current.archived;
  const rank = (item: MemoryEntry) => {
    const index = current.archiveCandidates.indexOf(item.memoryId);
    return index < 0 ? current.archiveCandidates.length : index;
  };
  return [...current.entries].sort((a, b) => rank(a) - rank(b));
});

function formatTime(value: string) {
  return new Date(value).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" });
}

async function showSource(item: MemoryEntry) {
  const id = item.memoryId;
  const collapse = sourceId.value === id;
  sourceId.value = "";
  reading.value = "";
  source.value = undefined;
  if (collapse) return;
  reading.value = id;
  error.value = "";
  try {
    const result = await databaseRequest<{ source: MemorySource }>(`/projects/${props.projectId}/agentMemory/entries/${id}/source`);
    if (reading.value !== id) return;
    source.value = result.source;
    sourceId.value = id;
  } catch (cause) {
    if (reading.value === id) error.value = cause instanceof Error ? cause.message : "读取原话失败";
  } finally {
    if (reading.value === id) reading.value = "";
  }
}

async function updateEntry(item: MemoryEntry, action: EntryAction) {
  if (!memory.value || entryDisabled.value) return;
  pending.value = {
    commandId: crypto.randomUUID(), expectedRevision: memory.value.revision,
    memoryId: item.memoryId, action, confirmed: action === "archive",
  };
  await sendPending();
}

async function open() {
  visible.value = true;
  if (!pending.value) await load();
}

async function load() {
  if (loading.value) return;
  reading.value = "";
  sourceId.value = "";
  source.value = undefined;
  loading.value = true;
  error.value = "";
  try {
    const result = await databaseRequest<{ memory: ProjectMemory }>(`/projects/${props.projectId}/agentMemory`);
    const current = result.memory;
    if (memory.value) memory.value.enabled = current.enabled;
    if (!dirty.value || draft.value === current.content) {
      memory.value = current;
      draft.value = current.content;
      latest.value = undefined;
    } else {
      latest.value = memory.value?.revision === current.revision ? undefined : current;
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "读取项目记忆失败";
  } finally {
    loading.value = false;
  }
}

async function setEnabled(enabled: boolean) {
  if (!memory.value || setting.value || saving.value || loading.value || pending.value) return;
  setting.value = true;
  error.value = "";
  try {
    const result = await databaseRequest<{ enabled: boolean }>(
      `/projects/${props.projectId}/agentMemory/settings`, "PUT", { commandId: crypto.randomUUID(), enabled },
    );
    memory.value.enabled = result.enabled;
    if (latest.value) latest.value.enabled = result.enabled;
  } catch (cause) {
    await load();
    error.value = cause instanceof Error ? cause.message : "更新记忆设置失败";
  } finally {
    setting.value = false;
  }
}

function reviewLatest() {
  if (!latest.value) return;
  memory.value = latest.value;
  latest.value = undefined;
}

function discard() {
  if (!memory.value || saving.value || pending.value) return;
  reviewLatest();
  draft.value = memory.value.content;
}

async function save() {
  if (!memory.value || !dirty.value || loading.value || saving.value || setting.value || latest.value || pending.value) return;
  pending.value = { commandId: crypto.randomUUID(), expectedRevision: memory.value.revision, content: draft.value };
  await sendPending();
}

async function sendPending() {
  const request = pending.value;
  if (!request || saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    const path = `/projects/${props.projectId}/agentMemory` + ("content" in request ? "" : "/entries");
    const result = await databaseRequest<{ revision: string }>(path, "PUT", request);
    if ("content" in request) memory.value = { ...memory.value!, content: request.content, revision: result.revision };
    pending.value = undefined;
    await load();
  } catch (cause) {
    if (cause instanceof DatabaseError && cause.status < 500) {
      pending.value = undefined;
      if (cause.details.errorCode === "memoryRevisionConflict") {
        await load();
        if (latest.value) return;
      }
    }
    error.value = cause instanceof Error ? cause.message : "保存失败，请核实原请求";
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped lang="scss">
.memoryHeading {
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: start;

  .headingIcon {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    flex: none;
    border-radius: var(--ui-radius-large);
    background: var(--el-fill-color-lighter);
    color: var(--el-color-primary);
  }

  h2 { margin: 0; font-size: 18px; font-weight: 600; }
  p { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.5; }
}

.projectMemory {
  display: grid;
  gap: 12px;
  max-height: min(65dvh, calc(100dvh - 176px));
  overflow: auto;

  :deep(.el-textarea__inner) { padding: 9px 11px; line-height: 1.65; }

  .memorySetting, .memoryToolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .memoryToolbar, .memoryNote {
    margin: 0;
    font-size: 12px;
    color: var(--el-text-color-secondary);
    line-height: 1.6;

    .overLimit { color: var(--el-color-danger); }
  }

  .memoryEntry {
    border-top: 1px solid var(--el-border-color-lighter);
    padding: 12px 0 0;
    display: grid;
    gap: 7px;
    min-width: 0;
    overflow-wrap: anywhere;

    .entryHeading, .entryMeta, .entryActions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 12px;
      font-size: 12px;
      color: var(--el-text-color-secondary);
    }

    .entryHeading:empty { display: none; }
    .entryActions { justify-content: flex-end; }
    .entryActions :deep(.el-button + .el-button) { margin-left: 0; }

    .entryText {
      margin: 0;
      line-height: 1.6;
      white-space: pre-wrap;
    }

    .entrySource {
      padding: 12px;
      border-left: 3px solid var(--el-color-primary-light-5);
      border-radius: var(--ui-radius-small);
      background: var(--el-fill-color-lighter);
      font-size: 13px;

      p { margin: 0; }
      p + p { margin-top: 8px; color: var(--el-text-color-secondary); }
    }
  }

  .memoryConflict {
    display: grid;
    gap: 8px;
    color: var(--el-color-warning-dark-2);

    p { margin: 0; }
    .el-button { justify-self: end; }
  }
}

.memoryFooter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  color: var(--el-text-color-secondary);
  font-size: 12px;

  span { margin-inline-end: auto; }
}
</style>
