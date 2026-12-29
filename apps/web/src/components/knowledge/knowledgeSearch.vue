<template>
  <section class="knowledgeSearch" aria-label="资料检索">
    <form class="searchForm" @submit.prevent="search">
      <div class="queryRow">
        <el-input v-model="query" :prefixIcon="IconSearch" placeholder="输入问题、资料标题或原文短语" aria-label="查询问题或精确短语" :maxlength="1000" :disabled="loading" clearable />
        <el-button nativeType="submit" type="primary" :loading="loading" :disabled="!query.trim()">检索</el-button>
      </div>
      <div class="searchOptions">
        <div class="optionField">
          <span>检索方式</span>
          <el-select v-model="mode" aria-label="检索方式" :disabled="loading">
            <el-option value="hybrid" label="Dense + BM25（RRF 融合）" />
            <el-option value="bm25" label="BM25 关键词" />
            <el-option value="dense" label="Dense 语义" />
            <el-option value="exact" label="精确短语或标题" />
          </el-select>
        </div>
        <div class="optionField">
          <span>资料范围</span>
          <el-select v-model="documentIds" aria-label="检索资料范围" multiple clearable collapseTags :disabled="loading" placeholder="全部已发布资料">
            <el-option v-for="document in availableDocuments" :key="document.id" :value="document.id" :label="document.title" />
          </el-select>
        </div>
        <div class="optionField">
          <span>证据上下文</span>
          <el-select v-model="contextMode" aria-label="证据上下文范围" :disabled="loading">
            <el-option value="chunk" label="仅命中片段" />
            <el-option value="neighbor" label="补相邻段落" />
            <el-option value="parent" label="优先补短父段" />
          </el-select>
        </div>
        <el-checkbox v-if="mode === 'hybrid'" v-model="rerank" :disabled="loading">按内容相关性重排</el-checkbox>
      </div>
    </form>
    <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
    <section v-if="result" class="searchResult" aria-labelledby="knowledgeResultTitle">
      <div class="resultHeading">
        <h3 id="knowledgeResultTitle">检索结果</h3>
        <p role="status">{{ result.evidence.length }} 个证据片段<template v-if="result.channels.length"> · {{ result.channels.join(' + ') }}</template><template v-if="result.reranked"> · 已重排</template> · {{ result.elapsedMs }} ms</p>
      </div>
      <el-alert v-for="reason in result.degradedReasons" :key="reason" :title="reason" type="warning" :closable="false" showIcon />
      <details class="resultDetails">
        <summary>查看检索详情</summary>
        <knowledgeSearchDetails :search="result" />
      </details>
      <p v-if="!result.evidence.length" class="emptyResults">本次没有返回证据。</p>
      <div v-else class="evidenceList">
        <article v-for="evidence in result.evidence" :key="evidence.evidenceId">
          <div class="evidenceHeader">
            <knowledgeCitation :projectId="projectId" :citation="{ ...evidence, retrievalId: result.retrievalId }" :label="`${evidence.rank === undefined ? '' : `${evidence.rank}. `}${evidence.title} · v${evidence.versionNumber}`" />
            <span v-if="evidence.contextKind" class="contextLabel">{{ evidence.contextKind === 'parent' ? '含完整父段' : '含相邻上下文' }}<template v-if="evidence.matchedChunkIds"> · 合并 {{ evidence.matchedChunkIds.length }} 个命中</template></span>
          </div>
          <pre>{{ evidence.content }}</pre>
        </article>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref } from "vue";
import { IconSearch } from "@tabler/icons-vue";
import { databaseRequest } from "@/lib/databaseApi";
import type { KnowledgeContextMode, KnowledgeDocument, KnowledgeSearch, KnowledgeSearchMode } from "@/lib/databaseKnowledge";
import knowledgeCitation from "./knowledgeCitation.vue";
import knowledgeSearchDetails from "./knowledgeSearchDetails.vue";

const props = defineProps<{ projectId: string; documents: KnowledgeDocument[] }>();
const availableDocuments = computed(() => props.documents.filter(document => !document.disabledAt && document.activeVersion));
const query = ref("");
const mode = ref<KnowledgeSearchMode>("hybrid");
const rerank = ref(false);
const contextMode = ref<KnowledgeContextMode>("chunk");
const documentIds = ref<string[]>([]);
const loading = ref(false);
const error = ref("");
const result = ref<KnowledgeSearch>();
const lifetime = new AbortController();

async function search() {
  if (loading.value || !query.value.trim()) return;
  loading.value = true;
  error.value = "";
  result.value = undefined;
  try {
    const body = {
      query: query.value.trim(), mode: mode.value, documentIds: documentIds.value.length ? [...documentIds.value] : null,
      rerank: mode.value === "hybrid" && rerank.value, contextMode: contextMode.value,
    };
    const response = await databaseRequest<KnowledgeSearch>(`/projects/${props.projectId}/knowledge/search`, "POST", body, lifetime.signal, 25000);
    result.value = response;
    result.value = await databaseRequest<KnowledgeSearch>(`/projects/${props.projectId}/knowledge/searches/${response.retrievalId}`, "GET", undefined, lifetime.signal);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "资料检索失败";
  } finally {
    loading.value = false;
  }
}

onScopeDispose(() => lifetime.abort());
</script>

<style scoped lang="scss">
.knowledgeSearch {
  display: grid;
  gap: 12px;

  .searchForm {
    display: grid;
    gap: 14px;
    padding: 16px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius-large);
    background: var(--el-fill-color-lighter);

    .queryRow { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
    .searchOptions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: end;
      gap: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--el-border-color-lighter);

      .optionField {
        display: grid;
        gap: 5px;
        min-width: 0;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }

      @media (max-width: 480px) { grid-template-columns: 1fr; gap: 9px; }
    }
  }

  .searchResult {
    display: grid;
    gap: 10px;

    .resultHeading {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 4px 10px;
      h3 { margin: 0; color: var(--el-text-color-primary); font-size: 15px; font-weight: 600; }
      p { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
    }

    .resultDetails {
      min-width: 0;
      padding: 9px 12px;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: var(--el-border-radius-base);
      summary { color: var(--el-color-primary); cursor: pointer; }
    }

    .emptyResults { margin: 0; padding: 14px; color: var(--el-text-color-secondary); text-align: center; }

    .evidenceList {
      display: grid;
      gap: 10px;

      article {
        min-width: 0;
        padding: 12px;
        border: 1px solid var(--el-border-color-lighter);
        border-radius: var(--ui-radius-large);

        .evidenceHeader {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px 10px;
          overflow-wrap: anywhere;
          .contextLabel { color: var(--el-text-color-secondary); font-size: 12px; }
        }

        pre { margin: 8px 0 0; max-height: 240px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; line-height: 1.65; }
      }
    }
  }
}
</style>
