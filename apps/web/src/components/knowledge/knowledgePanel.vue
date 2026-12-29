<template>
  <el-drawer v-model="visible" title="项目资料" size="min(720px, 100vw)" headerClass="knowledgeDrawerHeader" bodyClass="knowledgeDrawerBody" :closeOnClickModal="!busy && !pending" :beforeClose="close">
    <template #header="{ titleId, titleClass }">
      <div class="knowledgeHeading">
        <span class="headingIcon"><icon-books :size="22" aria-hidden="true" /></span>
        <div>
          <h2 :id="titleId" :class="titleClass">项目资料</h2>
          <p>管理供项目 Agent 检索和引用的资料。</p>
        </div>
      </div>
    </template>
    <section class="knowledgePanel">
      <div v-if="error || (pending && !busy)" class="notices">
        <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
        <div v-if="pending && !busy" class="pendingRequest" role="alert">
          <span>上一项操作的结果尚未确认。</span>
          <el-button size="small" type="warning" plain @click="runPending">核实原请求</el-button>
        </div>
      </div>

      <el-tabs v-model="activeTab" class="knowledgeTabs">
        <el-tab-pane name="library" label="资料库">
          <div class="library">
            <section class="importCard" aria-label="添加资料">
              <div class="uploadRow">
                <div>
                  <h3>添加资料</h3>
                  <p>TXT、Markdown、带文本层的 PDF 或 DOCX</p>
                </div>
                <input ref="fileInput" type="file" accept=".txt,.md,.pdf,.docx" hidden @change="selectFile" />
                <el-button type="primary" :icon="IconUpload" :disabled="busy || !!pending" @click="chooseUpload()">上传资料</el-button>
              </div>
              <div class="importRow">
                <el-select v-model="sourceId" aria-label="选择要导入的文本节点或附件" :disabled="busy || !!pending" filterable placeholder="选择文本节点或附件">
                  <el-option v-for="source in sources" :key="source.sourceId" :value="source.sourceId" :label="`${source.sourceType === 'attachment' ? '附件' : '节点'} · ${source.name}`" />
                </el-select>
                <el-button :icon="IconFileImport" :disabled="busy || !!pending || !sourceId" @click="importSource">导入快照</el-button>
              </div>
            </section>

            <section class="documents" aria-labelledby="knowledgeDocumentsTitle" :aria-busy="loading">
              <div class="listHeading">
                <div>
                  <h3 id="knowledgeDocumentsTitle">资料列表 <span v-if="documents.length">{{ documents.length }} 份</span></h3>
                  <p role="status">{{ loading ? '正在读取资料…' : `检索范围 v${revision}${channels.length ? ' · ' + channels.join(' + ') : ''}` }}</p>
                </div>
                <el-button :icon="IconRefresh" :loading="loading" :disabled="busy" @click="refresh">刷新</el-button>
              </div>
              <el-alert v-if="!loading && !embeddingConfigured" type="info" title="当前使用 BM25 关键词检索" description="配置向量模型后可使用语义检索。" :closable="false" showIcon />
              <el-alert v-else-if="denseMissingCount" type="info" :title="`${denseMissingCount} 份已发布资料可升级为混合检索`" :closable="false" showIcon />
              <div v-if="!loading && !error && !documents.length" class="emptyLibrary">
                <span class="emptyIcon"><icon-file-text :size="26" aria-hidden="true" /></span>
                <h4>暂无项目资料</h4>
                <p>上传文件，或从画布文本节点和对话附件导入快照。</p>
              </div>
              <article v-for="document in documents" :key="document.id" class="documentCard">
                <div class="documentHeader">
                  <span class="documentIcon"><icon-file-text :size="19" aria-hidden="true" /></span>
                  <div class="documentIdentity">
                    <h4>{{ document.title }}</h4>
                    <p v-if="document.activeVersion">已发布 v{{ document.activeVersion.versionNumber }} · {{ document.activeVersion.chunkCount }} 个片段 · {{ document.activeVersion.channels.join(' + ') }}</p>
                    <p v-else>尚未发布</p>
                  </div>
                  <el-tag size="small" round effect="light" :type="document.disabledAt ? 'info' : statusTypes[document.latestVersion.status]">
                    {{ document.disabledAt ? '已停用' : statusLabels[document.latestVersion.status] }}
                  </el-tag>
                </div>
                <div v-if="document.latestVersion.status !== 'ready' || document.latestVersion.id !== document.activeVersion?.id" class="versionStatus">
                  <span>目标版本 v{{ document.latestVersion.versionNumber }}</span>
                  <el-progress v-if="document.latestVersion.status === 'running'" :percentage="document.latestVersion.progress" :strokeWidth="6" />
                  <span v-if="document.latestVersion.phase === 'embed'">已保存 {{ document.latestVersion.embeddedChunkCount }} 个向量片段</span>
                </div>
                <el-alert v-if="document.latestVersion.error" :title="document.latestVersion.error" type="error" :closable="false" showIcon />
                <div v-if="document.latestVersion.parseReport?.coverage" class="parseCoverage">
                  <template v-if="document.latestVersion.parseReport.coverage.pages !== undefined">
                    已提取 {{ document.latestVersion.parseReport.coverage.pagesWithText }} / {{ document.latestVersion.parseReport.coverage.pages }} 页文本
                  </template>
                  <template v-else>
                    正文 {{ document.latestVersion.parseReport.coverage.paragraphs }} 段 · 已提取 {{ document.latestVersion.parseReport.coverage.indexedTables }} / {{ document.latestVersion.parseReport.coverage.tables }} 张表
                  </template>
                  <ul v-if="document.latestVersion.parseReport.warnings?.length" class="parseWarnings">
                    <li v-for="warning in document.latestVersion.parseReport.warnings" :key="warning.code">
                      {{ warning.message }}<template v-if="warning.locations.length"> · {{ warning.locations.map(formatKnowledgePosition).join('、') }}</template>
                      <template v-if="warning.count > warning.locations.length"> · 共 {{ warning.count }} 处</template>
                    </li>
                  </ul>
                </div>
                <div class="documentActions">
                  <el-button v-if="document.activeVersion" size="small" :icon="IconEye" :disabled="busy || loadingContent" @click="openContent(document.activeVersion)">查看原文</el-button>
                  <template v-if="!document.disabledAt">
                    <template v-if="document.latestVersion.status === 'needsReview'">
                      <el-button size="small" :disabled="busy || loadingContent" @click="openContent(document.latestVersion)">预览已提取文本</el-button>
                      <el-button size="small" type="primary" plain :disabled="busy || !!pending" @click="confirmScope(document.latestVersion)">确认检索范围</el-button>
                    </template>
                    <el-button v-if="canRetry(document.latestVersion)" size="small" type="primary" plain :disabled="busy || !!pending" @click="versionAction(document.latestVersion.id, 'retry')">{{ document.latestVersion.status === 'pending' ? '开始处理' : '继续处理' }}</el-button>
                    <el-dropdown trigger="click" :disabled="busy || !!pending" class="moreActions">
                      <el-button size="small" text :icon="IconDots" :disabled="busy || !!pending" :aria-label="`更多资料操作 ${document.title}`" />
                      <template #dropdown>
                        <el-dropdown-menu>
                          <el-dropdown-item :icon="IconReplace" @click="chooseUpload(document)">替换资料</el-dropdown-item>
                          <el-dropdown-item v-if="embeddingConfigured && !document.latestVersion.embeddingConfig && document.latestVersion.status !== 'needsReview'" @click="upgradeDocument(document)">升级混合检索</el-dropdown-item>
                          <el-dropdown-item v-if="['pending', 'running', 'needsReview', 'interrupted', 'failed'].includes(document.latestVersion.status)" :disabled="document.latestVersion.phase === 'cancelling'" @click="versionAction(document.latestVersion.id, 'cancel')">取消处理</el-dropdown-item>
                          <el-dropdown-item divided :icon="IconArchiveOff" @click="disableDocument(document)">停用资料</el-dropdown-item>
                        </el-dropdown-menu>
                      </template>
                    </el-dropdown>
                  </template>
                </div>
              </article>
            </section>
          </div>
        </el-tab-pane>
        <el-tab-pane name="search" label="检索与对照">
          <knowledgeSearch :projectId="projectId" :documents="documents" />
        </el-tab-pane>
      </el-tabs>
    </section>
    <el-dialog v-model="contentVisible" :title="page?.title ?? '资料原文'" width="min(760px, calc(100vw - 32px))" alignCenter appendToBody>
      <el-alert v-if="contentError" :title="contentError" type="error" :closable="false" showIcon />
      <div v-if="page" class="contentPage">
        <div class="contentMeta"><el-tag size="small" type="info" effect="plain">v{{ page.versionNumber }}</el-tag> {{ formatKnowledgeLocator(page.locator) }}</div>
        <el-alert v-if="!page.isCurrent" title="此版本当前未参与检索" type="info" :closable="false" showIcon />
        <pre>{{ page.content }}</pre>
      </div>
      <template v-if="page" #footer>
        <div class="pageActions">
          <el-button :icon="IconChevronLeft" :disabled="loadingContent || !previousOffsets.length" @click="previousPage">上一页</el-button>
          <el-button :disabled="loadingContent || page.nextOffset === null" @click="nextPage">下一页 <icon-chevron-right :size="15" aria-hidden="true" /></el-button>
        </div>
      </template>
    </el-dialog>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import { ElMessageBox } from "element-plus";
import { IconArchiveOff, IconBooks, IconChevronLeft, IconChevronRight, IconDots, IconEye, IconFileImport, IconFileText, IconRefresh, IconReplace, IconUpload } from "@tabler/icons-vue";
import { databaseRequest, DatabaseError } from "@/lib/databaseApi";
import { formatKnowledgeLocator, formatKnowledgePosition, uploadKnowledge, type KnowledgeDocument, type KnowledgeSource, type KnowledgeVersion, type KnowledgePage } from "@/lib/databaseKnowledge";
import knowledgeSearch from "./knowledgeSearch.vue";

const props = defineProps<{ projectId: string; eventVersion: number; flushCanvas: () => Promise<void> }>();
const visible = defineModel<boolean>({ default: false });
const activeTab = ref("library");
const documents = ref<KnowledgeDocument[]>([]);
const sources = ref<KnowledgeSource[]>([]);
const sourceId = ref("");
const revision = ref(0);
const channels = ref<string[]>([]);
const embeddingConfigured = ref(false);
const denseMissingCount = ref(0);
const loading = ref(false);
const busy = ref(false);
const error = ref("");
const fileInput = ref<HTMLInputElement>();
const replacing = ref<{ id: string; latestVersionId: string }>();
type Pending = { kind: "upload"; file: File; requestId: string; document?: { id: string; latestVersionId: string } }
  | { kind: "command"; path: string; body: Record<string, unknown> };
const pending = ref<Pending>();
defineExpose({ hasPending: computed(() => busy.value || !!pending.value) });
const lifetime = new AbortController();
const contentVisible = ref(false);
const page = ref<KnowledgePage>();
const loadingContent = ref(false);
const contentError = ref("");
const previousOffsets = ref<number[]>([]);
const statusLabels = { pending: "待处理", running: "处理中", needsReview: "待确认解析范围", ready: "已发布", failed: "处理失败", interrupted: "已中断", cancelled: "已取消" };
const statusTypes = { pending: "info", running: "primary", needsReview: "warning", ready: "success", failed: "danger", interrupted: "warning", cancelled: "info" } as const;
let refreshAgain = false;

async function refresh() {
  if (loading.value) { refreshAgain = true; return; }
  loading.value = true;
  try {
    const data = await databaseRequest<{ knowledgeRevision: number; documents: KnowledgeDocument[]; channels: string[];
      embeddingConfigured: boolean; denseMissingDocumentIds: string[] }>(`/projects/${props.projectId}/knowledge`, "GET", undefined, lifetime.signal);
    const options = await databaseRequest<{ sources: KnowledgeSource[] }>(`/projects/${props.projectId}/knowledge/sources`, "GET", undefined, lifetime.signal);
    documents.value = data.documents;
    revision.value = data.knowledgeRevision;
    channels.value = data.channels;
    embeddingConfigured.value = data.embeddingConfigured;
    denseMissingCount.value = data.denseMissingDocumentIds.length;
    sources.value = options.sources;
  } catch (cause) { if (!lifetime.signal.aborted) error.value = cause instanceof Error ? cause.message : "读取资料失败"; }
  finally {
    loading.value = false;
    if (refreshAgain && !lifetime.signal.aborted) { refreshAgain = false; void refresh(); }
  }
}

function chooseUpload(document?: KnowledgeDocument) {
  replacing.value = document ? { id: document.id, latestVersionId: document.latestVersionId } : undefined;
  fileInput.value?.click();
}

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy.value || pending.value) return;
  const textFile = /\.(txt|md)$/i.test(file.name);
  const documentFile = /\.(pdf|docx)$/i.test(file.name);
  const limit = (documentFile ? 20 : 5) * 1024 * 1024;
  if ((!textFile && !documentFile) || !file.size || file.size > limit) {
    error.value = "请选择非空文件。TXT 和 Markdown 最大 5 MiB，PDF 和 DOCX 最大 20 MiB。";
    return;
  }
  pending.value = { kind: "upload", file, requestId: crypto.randomUUID(), document: replacing.value };
  void runPending();
}

async function importSource() {
  const source = sources.value.find(item => item.sourceId === sourceId.value);
  if (!source || busy.value || pending.value) return;
  busy.value = true;
  error.value = "";
  try {
    await props.flushCanvas();
    const { name: _name, ...identity } = source;
    pending.value = { kind: "command", path: "import", body: { commandId: crypto.randomUUID(), ...identity } };
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "请先保存画布"; }
  finally { busy.value = false; }
  if (pending.value) await runPending();
}

async function runPending() {
  const operation = pending.value;
  if (!operation || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    if (operation.kind === "upload") await uploadKnowledge(props.projectId, operation.file, operation.requestId, lifetime.signal, operation.document);
    else await databaseRequest(`/projects/${props.projectId}/knowledge/${operation.path}`, "POST", operation.body, lifetime.signal);
    pending.value = undefined;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "操作结果尚未确认";
    if (cause instanceof DatabaseError && cause.status < 500) pending.value = undefined;
  } finally {
    busy.value = false;
    await refresh();
  }
}

function versionAction(versionId: string, action: "retry" | "cancel") {
  pending.value = { kind: "command", path: `versions/${versionId}/${action}`, body: { commandId: crypto.randomUUID() } };
  void runPending();
}

function canRetry(version: KnowledgeVersion) {
  return ["pending", "interrupted", "failed", "cancelled"].includes(version.status)
    && (!version.parseReport?.scopeId || version.parseReport.confirmed);
}

async function confirmScope(version: KnowledgeVersion) {
  const scopeId = version.parseReport?.scopeId;
  if (!scopeId || busy.value || pending.value) return;
  const accepted = await ElMessageBox.confirm(
    "索引仅使用本版本已提取的文本。请核对预览和解析告警后确认。", "确认可检索范围", { type: "warning" },
  ).then(() => true, () => false);
  if (!accepted || busy.value || pending.value) return;
  pending.value = { kind: "command", path: `versions/${version.id}/confirmScope`, body: { commandId: crypto.randomUUID(), scopeId } };
  await runPending();
}

function upgradeDocument(document: KnowledgeDocument) {
  pending.value = { kind: "command", path: `documents/${document.id}/reindex`, body: {
    commandId: crypto.randomUUID(), expectedVersionId: document.latestVersionId,
  } };
  void runPending();
}

async function disableDocument(document: KnowledgeDocument) {
  const accepted = await ElMessageBox.confirm("停用后不再参与新检索，旧回答引用仍可读取原文。", "停用资料", { type: "warning" }).then(() => true, () => false);
  if (!accepted || busy.value || pending.value) return;
  pending.value = { kind: "command", path: `documents/${document.id}/disable`, body: {
    commandId: crypto.randomUUID(), expectedKnowledgeRevision: revision.value, expectedVersionId: document.latestVersionId,
  } };
  await runPending();
}

async function readPage(versionId: string, offset: number) {
  loadingContent.value = true;
  contentError.value = "";
  try {
    page.value = await databaseRequest<KnowledgePage>(`/projects/${props.projectId}/knowledge/versions/${versionId}/content?offset=${offset}`, "GET", undefined, lifetime.signal);
    return true;
  } catch (cause) {
    contentError.value = cause instanceof Error ? cause.message : "读取原文失败";
    if (!contentVisible.value) error.value = contentError.value;
    return false;
  }
  finally { loadingContent.value = false; }
}

async function openContent(version: KnowledgeVersion) {
  previousOffsets.value = [];
  if (await readPage(version.id, 0)) contentVisible.value = true;
}

async function nextPage() {
  if (!page.value || page.value.nextOffset === null) return;
  const oldOffset = page.value.offset;
  if (await readPage(page.value.versionId, page.value.nextOffset)) previousOffsets.value.push(oldOffset);
}

async function previousPage() {
  const offset = previousOffsets.value.at(-1);
  if (page.value && offset !== undefined && await readPage(page.value.versionId, offset)) previousOffsets.value.pop();
}

function close(done: () => void) { if (!busy.value && !pending.value) done(); }
watch(visible, value => { if (value) void refresh(); });
watch(() => props.eventVersion, () => { if (visible.value) void refresh(); });
const poll = setInterval(() => { if (visible.value && documents.value.some(item => item.latestVersion.status === "running")) void refresh(); }, 3000);
onScopeDispose(() => { clearInterval(poll); lifetime.abort(); });
</script>

<style scoped lang="scss">
:global(.el-drawer__header.knowledgeDrawerHeader) {
  padding: 20px 24px 14px;
  margin: 0;
  align-items: center;
}

:global(.el-drawer__body.knowledgeDrawerBody) { padding: 0 24px 24px; }

@media (max-width: 480px) {
  :global(.el-drawer__header.knowledgeDrawerHeader), :global(.el-drawer__body.knowledgeDrawerBody) { padding-inline: 16px; }
}

.knowledgeHeading {
  display: flex;
  align-items: center;
  gap: 12px;

  .headingIcon {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    flex: none;
    border-radius: var(--ui-radius-large);
    background: var(--el-color-primary-light-9);
    color: var(--el-color-primary);
  }

  h2 { margin: 0; color: var(--el-text-color-primary); font-size: 18px; font-weight: 600; }
  p { margin: 4px 0 0; font-size: 13px; line-height: 1.5; }
}

.knowledgePanel {
  .notices {
    display: grid;
    gap: 8px;
    margin-bottom: 8px;
    .pendingRequest {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 9px 12px;
      border-radius: var(--el-border-radius-base);
      background: var(--el-color-warning-light-9);
      color: var(--el-text-color-regular);
      font-size: 13px;
    }
  }

  .knowledgeTabs {
    .library {
      display: grid;
      gap: 22px;

      h3 { margin: 0; color: var(--el-text-color-primary); font-size: 15px; font-weight: 600; }
      p { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.5; }

      .importCard {
        display: grid;
        gap: 14px;
        padding: 16px;
        border: 1px solid var(--el-border-color-lighter);
        border-radius: var(--ui-radius-large);
        background: var(--el-fill-color-lighter);

        .uploadRow, .importRow { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .uploadRow { flex-wrap: wrap; }
        .importRow {
          padding-top: 12px;
          border-top: 1px solid var(--el-border-color-lighter);
          .el-select { flex: 1; min-width: 0; }
        }
      }

      .documents {
        display: grid;
        gap: 10px;

        .listHeading {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          h3 span { margin-inline-start: 4px; color: var(--el-text-color-secondary); font-size: 12px; font-weight: 400; }
          p { font-size: 12px; }
        }

        .emptyLibrary {
          display: grid;
          justify-items: center;
          padding: 26px 16px;
          border: 1px dashed var(--el-border-color);
          border-radius: var(--ui-radius-large);
          background: var(--el-fill-color-lighter);
          text-align: center;
          .emptyIcon { display: grid; place-items: center; width: 50px; height: 50px; border-radius: 50%; background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
          h4 { margin: 12px 0 0; color: var(--el-text-color-primary); font-size: 15px; font-weight: 600; }
        }

        .documentCard {
          display: grid;
          gap: 10px;
          min-width: 0;
          padding: 13px 14px;
          border: 1px solid var(--el-border-color-lighter);
          border-radius: var(--ui-radius-large);
          background: var(--el-fill-color-blank);

          .documentHeader {
            display: flex;
            align-items: flex-start;
            gap: 10px;

            .documentIcon {
              display: grid;
              place-items: center;
              flex: none;
              width: 36px;
              height: 36px;
              border-radius: var(--el-border-radius-base);
              background: var(--el-color-primary-light-9);
              color: var(--el-color-primary);
            }

            .documentIdentity {
              flex: 1;
              min-width: 0;
              overflow-wrap: anywhere;
              h4 { margin: 0; color: var(--el-text-color-primary); font-size: 14px; font-weight: 600; line-height: 1.5; }
              p { margin-top: 2px; font-size: 12px; }
            }
          }

          .versionStatus {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 8px;
            color: var(--el-text-color-secondary);
            font-size: 12px;
            .el-progress { flex: 1; min-width: 112px; }
          }

          .parseCoverage {
            padding: 8px 10px;
            border-radius: var(--el-border-radius-base);
            background: var(--el-fill-color-light);
            color: var(--el-text-color-secondary);
            font-size: 12px;
            line-height: 1.55;
            .parseWarnings { margin: 5px 0 0; padding-inline-start: 18px; color: var(--el-color-warning-dark-2); }
          }

          .documentActions {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 8px;
            padding-top: 9px;
            border-top: 1px solid var(--el-border-color-lighter);
            .el-button { margin: 0; }
            .moreActions { margin-inline-start: auto; }
          }
        }
      }
    }
  }
}

.contentPage {
  display: grid;
  gap: 10px;
  .contentMeta { display: flex; align-items: center; gap: 8px; color: var(--el-text-color-secondary); font-size: 13px; }
  pre {
    margin: 0;
    padding: 14px 16px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius-large);
    background: var(--el-fill-color-lighter);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 56dvh;
    overflow: auto;
    font: inherit;
    line-height: 1.7;
  }
}

.pageActions {
  display: flex;
  justify-content: space-between;
  svg { margin-inline-start: 4px; }
}
</style>
