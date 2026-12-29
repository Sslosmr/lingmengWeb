<template>
  <span class="knowledgeCitation">
    <button class="citationButton" type="button" :title="`${citation.title} · v${citation.versionNumber}`" @click="open">{{ label ?? citation.title }}</button>
    <el-dialog v-model="visible" :title="citation.title" width="min(760px, 92vw)" appendToBody>
      <div class="citationSource">
        <p>版本 {{ citation.versionNumber }} · {{ formatKnowledgeLocator(citation.locator) }}</p>
        <p v-if="citation.locator.headingPath.length">{{ citation.locator.headingPath.join(' / ') }}</p>
        <p v-if="evidence && !evidence.isCurrent">{{ evidence.availability === 'disabled' ? '此资料已停用' : '此资料已有其他发布版本' }}，以下保留回答当时的依据。</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-if="loading" role="status">正在读取来源…</p>
        <pre v-if="evidence" class="sourceText">{{ evidence.content }}</pre>
        <el-button v-if="evidence && !page" :disabled="loading" @click="readPage(citation.locator.start)">查看原文及后文</el-button>
        <el-button :loading="loadingDetails" @click="openSearchDetails">{{ detailsVisible ? '收起检索详情' : '检索详情' }}</el-button>
        <knowledgeSearchDetails v-if="detailsVisible && searchDetails" :search="searchDetails" />
        <section v-if="page" class="sourcePage">
          <p>{{ formatKnowledgeLocator(page.locator) }}</p>
          <pre class="sourceText">{{ page.content }}</pre>
          <el-button :disabled="loading || !previousOffsets.length" @click="previousPage">上一页</el-button>
          <el-button :disabled="loading || page.nextOffset === null" @click="nextPage">下一页</el-button>
        </section>
      </div>
    </el-dialog>
  </span>
</template>

<script setup lang="ts">
import { onScopeDispose, ref } from "vue";
import { databaseRequest } from "@/lib/databaseApi";
import { formatKnowledgeLocator, type KnowledgeCitation, type KnowledgeEvidence, type KnowledgePage, type KnowledgeSearch } from "@/lib/databaseKnowledge";
import knowledgeSearchDetails from "./knowledgeSearchDetails.vue";

const props = defineProps<{ projectId: string; citation: KnowledgeCitation; label?: string }>();
const visible = ref(false);
const loading = ref(false);
const error = ref("");
const evidence = ref<KnowledgeEvidence>();
const page = ref<KnowledgePage>();
const previousOffsets = ref<number[]>([]);
const searchDetails = ref<KnowledgeSearch>();
const detailsVisible = ref(false);
const loadingDetails = ref(false);
const lifetime = new AbortController();
onScopeDispose(() => lifetime.abort());

async function open() {
  visible.value = true;
  loading.value = true;
  error.value = "";
  page.value = undefined;
  previousOffsets.value = [];
  detailsVisible.value = false;
  try {
    evidence.value = await databaseRequest<KnowledgeEvidence>(
      `/projects/${props.projectId}/knowledge/searches/${props.citation.retrievalId}/evidence/${props.citation.evidenceId}`,
      "GET", undefined, lifetime.signal,
    );
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "无法读取原引用"; }
  finally { loading.value = false; }
}

async function openSearchDetails() {
  if (loadingDetails.value) return;
  if (searchDetails.value) { detailsVisible.value = !detailsVisible.value; return; }
  loadingDetails.value = true;
  error.value = "";
  try {
    searchDetails.value = await databaseRequest<KnowledgeSearch>(
      `/projects/${props.projectId}/knowledge/searches/${props.citation.retrievalId}`, "GET", undefined, lifetime.signal,
    );
    detailsVisible.value = true;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "读取检索详情失败"; }
  finally { loadingDetails.value = false; }
}

async function readPage(offset: number): Promise<boolean> {
  loading.value = true;
  error.value = "";
  try {
    page.value = await databaseRequest<KnowledgePage>(
      `/projects/${props.projectId}/knowledge/versions/${props.citation.versionId}/content?offset=${offset}`,
      "GET", undefined, lifetime.signal,
    );
    return true;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : "读取原文失败"; return false; }
  finally { loading.value = false; }
}

async function nextPage() {
  if (!page.value || page.value.nextOffset === null) return;
  const previous = page.value.offset;
  if (await readPage(page.value.nextOffset)) previousOffsets.value.push(previous);
}

async function previousPage() {
  const offset = previousOffsets.value.at(-1);
  if (offset !== undefined && await readPage(offset)) previousOffsets.value.pop();
}
</script>

<style scoped lang="scss">
.knowledgeCitation {
  .citationButton {
    border: 0;
    border-radius: 4px;
    padding: 2px 6px;
    color: var(--el-color-primary);
    background: var(--el-color-primary-light-9);
    font: inherit;
    cursor: pointer;
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  }
}
.citationSource {
  .sourceText { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; line-height: 1.7; max-height: 45vh; overflow: auto; }
  .sourcePage { border-top: 1px solid var(--el-border-color); margin-top: 16px; }
}
</style>
