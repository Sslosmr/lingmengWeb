<template>
  <section class="knowledgeSearchDetails" aria-label="检索详情">
    <p>查询：{{ search.query }} · 范围版本 {{ search.knowledgeRevision }}</p>
    <p>采用通道：{{ search.channels.join(' + ') || '无' }} · {{ search.elapsedMs }} ms</p>
    <p v-if="search.coverage">资料 {{ search.coverage.documentCount }} 份 · 向量已覆盖 {{ search.coverage.denseDocumentCount }} 份</p>
    <p v-for="reason in search.degradedReasons" :key="reason" class="degradedReason">{{ reason }}</p>
    <template v-if="search.details?.candidates">
      <p v-if="search.mode === 'hybrid'">RRF 等权融合 · 常数 {{ search.details.config.rrfConstant }} · 每路最多 {{ search.details.config.candidateLimit }} 条</p>
      <p v-if="search.details.usage.requests">查询向量调用 {{ search.details.usage.requests }} 次 · 输入 tokens {{ search.details.usage.inputTokens ?? '未报告' }}</p>
      <p v-if="search.details.rerank">
        {{ search.details.rerank.model }} · {{ search.details.rerank.candidateCount }} 个候选 · {{ rerankStatus[search.details.rerank.status] }}
        <template v-if="search.details.rerank.usage"> · 输入 tokens {{ search.details.rerank.usage.inputTokens ?? '未报告' }}</template>
        <template v-else-if="search.details.rerank.reason"> · {{ search.details.rerank.reason }}</template>
      </p>
      <p v-if="search.details.evidenceBytes !== undefined">工具结果 {{ search.details.evidenceBytes }} 字节 · {{ expandedCount }} 个片段补充了上下文</p>
      <p>{{ timingSummary }}</p>
      <div class="candidateTable">
        <table>
          <thead>
            <tr>
              <th>最终排名</th><th>来源与位置</th>
              <th v-if="search.mode === 'exact'">精确匹配排名</th>
              <template v-else><th>BM25 排名 / 分数</th><th>Dense 排名 / 相似度</th></template>
              <th v-if="search.reranked">RRF 排名 / 分数</th>
              <th>{{ search.reranked ? '重排分数' : '最终分数' }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="candidate in search.details.candidates" :key="candidate.chunkId">
              <td>{{ candidate.rank }}</td>
              <td>
                <span>{{ candidate.title }}</span>
                <span class="locator"><template v-if="candidate.locator.headingPath.length">{{ candidate.locator.headingPath.join(' / ') }} · </template>{{ formatKnowledgeLocator(candidate.locator) }}</span>
                <details><summary>检索片段预览</summary><pre>{{ candidate.preview }}</pre></details>
              </td>
              <td v-if="search.mode === 'exact'">{{ candidate.matches.exact?.rank }}</td>
              <template v-else>
                <td>{{ formatMatch(candidate.matches.bm25) }}</td>
                <td>{{ formatMatch(candidate.matches.dense) }}</td>
              </template>
              <td v-if="search.reranked">{{ candidate.retrievalRank }} / {{ candidate.score.toFixed(6) }}</td>
              <td>{{ (candidate.rerankScore ?? candidate.score).toFixed(6) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <details class="versionList">
        <summary>本次采用的发布版本（{{ search.details.versionManifest.length }} 份）</summary>
        <p v-for="version in search.details.versionManifest" :key="version.versionId">{{ version.name }} · v{{ version.versionNumber }} · {{ version.versionId }}</p>
      </details>
    </template>
    <p v-else>这次历史检索未记录各路排名详情。</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { formatKnowledgeLocator, type KnowledgeMatch, type KnowledgeSearch } from "@/lib/databaseKnowledge";

const props = defineProps<{ search: KnowledgeSearch }>();
const timingLabels: Record<string, string> = {
  snapshotMs: "范围与版本", bm25Ms: "BM25", embeddingMs: "查询向量", denseMs: "Dense（含查询向量）", exactMs: "精确匹配",
  rerankMs: "重排", evidenceMs: "证据装配", totalMs: "合计",
};
const rerankStatus = { applied: "已重排", skipped: "跳过重排", fallback: "已回退" };
const expandedCount = computed(() => props.search.evidence.filter(evidence => evidence.contextKind).length);
const timingSummary = computed(() => Object.entries(props.search.details?.timings ?? {})
  .map(([name, value]) => `${timingLabels[name] ?? name}：${value} ms`).join(" · "));

function formatMatch(match?: KnowledgeMatch) {
  return match ? `${match.rank} / ${match.score.toFixed(4)}` : "未命中";
}
</script>

<style scoped lang="scss">
.knowledgeSearchDetails {
  overflow-wrap: anywhere;
  .degradedReason { color: var(--el-color-warning-dark-2); }
  .candidateTable {
    max-height: 45vh;
    overflow-x: auto;
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
      th, td { padding: 8px; border-bottom: 1px solid var(--el-border-color); text-align: left; vertical-align: top; }
      .locator { display: block; color: var(--el-text-color-secondary); }
      pre { white-space: pre-wrap; min-width: 160px; }
    }
  }
  .versionList { margin-top: 12px; font-size: 12px; }
}
</style>
