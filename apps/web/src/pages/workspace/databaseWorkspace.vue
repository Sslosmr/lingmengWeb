<template>
  <main class="databaseWorkspace" :style="{ '--agentWidth': `${agentVisible ? agentWidth : 0}px` }">
    <canvasPanel v-if="session" :key="session.canvasId" v-model:selectedTool="selectedTool" ref="canvasRef" class="canvasPanel" :inert="switching || creating" :settingsVisible="settingsVisible" :runtimeKey="session.canvasId" :databaseSession="session" :databaseBlocked="blocked" />
    <header class="workspaceHeader">
      <workspaceMenu @openSettings="settingsVisible = true" />
      <el-card class="canvasMenu" shadow="never" :bodyStyle="{ padding: '3px 6px' }">
        <div class="menuContent">
          <span class="projectName" :title="project.project.value?.name">{{ project.project.value?.name }}</span>
          <el-divider direction="vertical" />
          <el-dropdown trigger="click" :disabled="switching || creating || project.loading.value" @command="switchCanvas">
            <el-button class="menuButton" text aria-label="切换画布">
              {{ session?.confirmed.value.canvas.name || '画布' }} <icon-chevron-down :size="14" aria-hidden="true" />
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="item in project.sessions.values()" :key="item.canvasId" :command="item.canvasId" :disabled="item.canvasId === canvasId || !!pendingCreate">
                  {{ item.confirmed.value.canvas.name }}
                </el-dropdown-item>
                <el-dropdown-item command="new" :icon="IconPlus" :divided="project.sessions.size > 0">{{ pendingCreate ? '核实画布创建' : '新增画布' }}</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-button class="menuButton" text @click="knowledgeVisible = true">项目资料</el-button>
        </div>
      </el-card>
      <span v-if="visibleStatus" class="saveState" role="status">{{ visibleStatus }}</span>
    </header>
    <div class="workspaceNotices">
      <div v-if="project.error.value" class="errorPanel" role="alert">
        {{ project.error.value }} <el-button @click="project.load()">重新读取项目</el-button>
      </div>
      <section v-if="session?.conflict.value || session?.requestState.value === 'unknown'" class="conflictPanel" role="alert">
        <p>{{ session.conflict.value || session.error.value }}。本地草稿仍保留。</p>
        <el-button v-if="session.requestState.value === 'unknown'" @click="session.retry()">用原命令核实结果</el-button>
        <template v-else>
          <el-button @click="resolve(false)">放弃草稿并采用服务器版本</el-button>
          <el-button @click="resolve(true)">确认保留草稿，基于新版本提交</el-button>
        </template>
        <el-button @click="showDrafts = !showDrafts">查看可复制草稿</el-button>
        <textarea v-if="showDrafts" class="draftContent" readonly aria-label="保留的草稿" :value="draftContent" />
      </section>
      <section v-for="upload in session?.orphanUploads.value ?? []" :key="upload.nodeId" class="conflictPanel" role="alert">
        素材节点已删除，原上传结果仍需核实；已上传资源会保留。
        <el-button @click="retryOrphanUpload(upload.nodeId)">核实原上传</el-button>
      </section>
      <section v-for="operation in session?.derivations.values() ?? []" :key="operation.id" class="conflictPanel" role="status">
        {{ operation.label }} · {{ operation.mediaType === 'video' ? '导出视频' : '派生图片' }} {{ operation.completed }} / {{ operation.total }} · {{ derivationLabels[operation.status] }}
        <span v-if="operation.error">：{{ operation.error }}</span>
        <el-button v-if="operation.canRetry" @click="handleDerivation(operation.id, 'retry')">{{ ['uploadUnknown', 'commitUnknown'].includes(operation.status) ? '核实原请求' : '保存派生结果' }}</el-button>
        <el-button v-if="operation.canDiscard" @click="handleDerivation(operation.id, 'discard')">放弃本次派生</el-button>
      </section>
    </div>
    <workspaceTools v-model:selectedTool="selectedTool" v-model:agentVisible="agentVisible" :canAddNode="!!canvasRef?.canvasReady && !blocked && !settingsVisible" :agentDisabled="!session" @addNode="canvasRef?.addNodeAtPointer()" />
    <floatingAgent v-model="agentVisible" :projectId="projectId" :canvasId="canvasId" :flushCanvas="project.flush" @resize="agentWidth = $event" />
    <knowledgePanel ref="knowledgeRef" v-model="knowledgeVisible" :projectId="projectId" :eventVersion="project.knowledgeEvent.value" :flushCanvas="project.flush" />
    <settings v-model="settingsVisible" />
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, provide, ref, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconChevronDown, IconPlus } from "@tabler/icons-vue";
import canvasPanel from "./panels/canvas/index.vue";
import floatingAgent from "./components/floatingAgent.vue";
import workspaceMenu from "./components/workspaceMenu.vue";
import workspaceTools from "./components/workspaceTools.vue";
import settings from "@/components/settings/index.vue";
import knowledgePanel from "@/components/knowledge/knowledgePanel.vue";
import { createDatabaseProject } from "@/lib/databaseProject";
import { databaseRequest, DatabaseError, type CanvasMeta } from "@/lib/databaseApi";
import { useWorkspaceStore } from "@/stores/workspace";

const props = defineProps<{ projectId: string }>();
const project = createDatabaseProject(props.projectId);
provide("databaseProject", project);
const workspaceStore = useWorkspaceStore();
const canvasId = ref("");
const canvasRef = ref<InstanceType<typeof canvasPanel>>();
provide("databaseSelectedNodes", () => ({ canvasId: canvasId.value, nodeIds: canvasRef.value?.getSelectedNodeIds() ?? [] }));
const switching = ref(false);
const creating = ref(false);
const pendingCreate = ref<{ commandId: string; name: string }>();
const showDrafts = ref(false);
const agentVisible = ref(true);
const agentWidth = ref(0);
const selectedTool = ref<"move" | "hand">("move");
const settingsVisible = ref(false);
const knowledgeVisible = ref(false);
const knowledgeRef = ref<InstanceType<typeof knowledgePanel>>();
const derivationLabels = { preparing: "正在准备", uploading: "正在上传", uploadUnknown: "上传结果待核实", ready: "等待保存",
  committing: "正在保存节点", commitUnknown: "保存结果待核实", conflict: "保存冲突", failed: "操作未完成", succeeded: "已保存" };
const session = computed(() => project.sessions.get(canvasId.value));
const blocked = computed(() => switching.value || creating.value || !!pendingCreate.value || !!session.value?.conflict.value || ["unknown", "rejected"].includes(session.value?.requestState.value ?? ""));
const draftContent = computed(() => JSON.stringify({
  drafts: [...(session.value?.drafts.values() ?? [])].map(({ kind, nodeId, value }) => ({ kind, nodeId, value })),
  pendingCommand: session.value?.pendingCommand.value,
}, null, 2));
const visibleStatus = computed(() => project.loading.value ? "正在读取项目" : session.value?.requestState.value === "unknown" ? "命令结果待核实"
  : session.value?.generationUnknown.value ? "任务请求待核实，请选择对应节点核实原请求"
  : session.value?.conflict.value ? "存在编辑冲突" : session.value?.dirty.value ? "正在保存" : project.eventState.value === "已连接" ? "" : project.eventState.value);
watch(() => [...project.sessions.keys()], ids => { if (!ids.includes(canvasId.value)) canvasId.value = ids[0] ?? ""; });
onMounted(project.load);
onScopeDispose(project.dispose);

async function switchCanvas(id: string) {
  if (id === "new") return addCanvas();
  if (id === canvasId.value || switching.value || pendingCreate.value) return;
  switching.value = true;
  try { await project.flush(); canvasId.value = id; }
  catch (cause) { ElMessage.error(cause instanceof Error ? cause.message : "请先处理未保存修改"); }
  finally { switching.value = false; }
}
async function addCanvas() {
  if (creating.value) return;
  creating.value = true;
  try {
    await project.flush();
    if (!pendingCreate.value) {
      const answer = await ElMessageBox.prompt("请输入画布名称", "新增画布", { inputValidator: value => !!value?.trim() && [...value.trim()].length <= 200 || "名称须为 1～200 字符" }).catch(() => undefined);
      if (!answer) return;
      pendingCreate.value = { commandId: crypto.randomUUID(), name: answer.value.trim() };
    }
    creating.value = true;
    const result = await databaseRequest<{ canvas: CanvasMeta }>(`/projects/${props.projectId}/canvases`, "POST", pendingCreate.value, project.signal);
    await project.load();
    canvasId.value = result.canvas.id;
    pendingCreate.value = undefined;
  } catch (cause) {
    if (cause instanceof DatabaseError && cause.status < 500) pendingCreate.value = undefined;
    ElMessage.error(cause instanceof Error ? cause.message : "创建画布失败，请使用原请求核实");
  }
  finally { creating.value = false; }
}
async function resolve(keep: boolean) {
  try { await session.value?.resolveConflict(keep); }
  catch (cause) { ElMessage.error(cause instanceof Error ? cause.message : "处理草稿失败"); }
}
async function retryOrphanUpload(nodeId: string) {
  try { await session.value?.persistence.retryAssetUpload(nodeId); }
  catch (cause) { ElMessage.error(cause instanceof Error ? cause.message : "原上传核实失败"); }
}
async function handleDerivation(id: string, action: "retry" | "discard") {
  try { await session.value?.persistence.derivations?.[action](id); }
  catch (cause) { ElMessage.error(cause instanceof Error ? cause.message : "处理派生操作失败"); }
}
onBeforeRouteLeave(async () => {
  if (knowledgeRef.value?.hasPending) { ElMessage.warning("请先核实项目资料操作的结果"); return false; }
  switching.value = true;
  try {
    await project.flush();
    if (pendingCreate.value) throw new Error("画布创建结果尚未核实");
    if (workspaceStore.pendingDatabaseAgentMessage?.projectId === props.projectId) workspaceStore.pendingDatabaseAgentMessage = null;
    return true;
  }
  catch (cause) { switching.value = false; ElMessage.warning(cause instanceof Error ? cause.message : "请先处理草稿"); return false; }
});
function beforeUnload(event: BeforeUnloadEvent) {
  if (pendingCreate.value || knowledgeRef.value?.hasPending || [...project.sessions.values()].some(item => item.dirty.value)) { event.preventDefault(); event.returnValue = ""; }
}
window.addEventListener("beforeunload", beforeUnload);
onScopeDispose(() => window.removeEventListener("beforeunload", beforeUnload));
</script>

<style scoped lang="scss">
.databaseWorkspace {
  position: relative;
  width: 100%;
  height: 100dvh;
  background: var(--el-bg-color);
  .workspaceHeader {
    position: absolute;
    top: 15px;
    left: 15px;
    z-index: 5;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    max-width: calc(100% - var(--agentWidth, 0px) - 30px);
    .canvasMenu {
      min-width: 0;
      .menuContent {
        display: flex;
        align-items: center;
        gap: 4px;
        .projectName { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 7px; font-size: 13px; }
        .menuButton { height: 32px; margin: 0; padding: 0 7px; }
      }
    }
    .saveState { font-size: 13px; color: var(--el-text-color-secondary); }
  }
  .workspaceNotices {
    position: absolute;
    z-index: 5;
    top: 62px;
    left: 15px;
    width: min(600px, calc(100% - var(--agentWidth, 0px) - 30px));
    max-height: calc(100% - 124px);
    overflow: auto;
    .errorPanel, .conflictPanel {
      padding: 12px;
      color: var(--el-color-danger);
      background: var(--el-fill-color-light);
      .draftContent { display: block; width: 100%; min-height: 130px; margin-top: 10px; }
    }
  }
  .canvasPanel {
    position: absolute;
    inset: 0;
    width: calc(100% - var(--agentWidth, 0px));
    container: canvasWorkspace / inline-size;
  }
}
</style>
