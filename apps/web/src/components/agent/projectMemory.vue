<template>
  <el-button text circle aria-label="项目记忆" title="项目记忆" @click="open"><icon-brain :size="16" aria-hidden="true" /></el-button>
  <el-dialog v-model="visible" title="项目记忆" width="min(640px, calc(100vw - 32px))" alignCenter appendToBody>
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
      <el-input v-if="memory" v-model="draft" type="textarea" :rows="12" resize="vertical" :disabled="saving || !!pending" aria-label="项目记忆 Markdown" />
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
        <el-button v-else type="primary" :icon="IconDeviceFloppy" :loading="saving" :disabled="!dirty || loading || !!latest || setting" @click="save">保存修改</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { IconDeviceFloppy, IconRefresh } from "@tabler/icons-vue";
import { databaseRequest, DatabaseError } from "@/lib/databaseApi";

type ProjectMemory = { revision: string; content: string; enabled: boolean };
type MemoryCommand = { commandId: string; expectedRevision: string; content: string };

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

async function open() {
  visible.value = true;
  if (!pending.value) await load();
}

async function load() {
  if (loading.value) return;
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
    const result = await databaseRequest<{ revision: string }>(`/projects/${props.projectId}/agentMemory`, "PUT", request);
    memory.value = { ...memory.value!, content: request.content, revision: result.revision };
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

  .memorySetting {
    display: flex;
    justify-content: space-between;
    align-items: center;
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
