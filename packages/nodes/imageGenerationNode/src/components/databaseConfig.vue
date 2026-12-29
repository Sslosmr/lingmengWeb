<template>
  <el-card class="promptCard" shadow="never" :bodyStyle="{ padding: '14px 16px 12px' }">
    <referenceItem v-if="refList.length" :modelValue="refList" @update:modelValue="reorder" @remove="removeReference" @preview="setReferencePreview" />
    <promptInput :modelValue="editorModel" :references="referenceMentions" stableReferences expandable @update:modelValue="savePrompt" />
    <div class="promptFooter">
      <el-select class="modelSelect" filterable placement="top-start" :modelValue="modelKey" :loading="loading" :disabled="generation.sending || generation.unknown" aria-label="生成模型"
        placeholder="选择图片模型" noDataText="暂无可用图片模型" @update:modelValue="selectModel" @visible-change="visible => visible && loadModels()">
        <template #prefix><icon-sparkles :size="17" /></template>
        <el-option v-for="model in models" :key="JSON.stringify([model.providerId, model.modelId])"
          :label="model.label" :value="JSON.stringify([model.providerId, model.modelId])" />
      </el-select>
      <generationSettings :size="config.size ?? ''" :ratio="config.ratio ?? ''" :sizes="selectedModel?.imageSizes ?? []" :ratios="selectedModel?.imageRatios ?? []"
        :disabled="!selectedModel || generation.sending || generation.unknown" @update:size="size => save({ ...config, size })" @update:ratio="ratio => save({ ...config, ratio })">
        <p v-if="selectedModel" class="referenceLimits">参考图片最多 {{ selectedModel.maxReferenceImages }} 张，单张不超过 {{ selectedModel.referenceMaxBytes / 1048576 }} MiB，每条边不超过 {{ selectedModel.referenceMaxDimension }} 像素</p>
      </generationSettings>
      <div class="generationActions">
        <el-button v-if="generation.unknown" type="primary" @click="act(generation.retry)">核实原请求</el-button>
        <el-button v-else-if="generation.generating" class="sendButton" :icon="IconPlayerStop" :loading="generation.sending" :disabled="!generation.job?.canCancel || generation.sending"
          aria-label="取消任务" :title="generation.job?.canCancel ? '取消尚未提交的任务' : '当前模型不支持取消已提交的任务'" @click="act(generation.cancel)" />
        <el-button v-else class="sendButton" :icon="IconArrowUp" :loading="generation.sending" :disabled="generation.sending || !selectedModel || !config.size || !config.ratio"
          title="生成图片" aria-label="生成图片" @click="act(() => generation.submit(selectedModel!.configVersion))" />
      </div>
    </div>
    <p v-if="generation.state.error" class="requestError" role="alert">{{ generation.state.error }}</p>
    <p v-if="generation.job?.errorMessage" class="requestError" role="alert">{{ generation.job.errorMessage }}</p>
    <details v-if="generation.job" class="jobDetails">
      <summary>任务详情</summary>
      <span>任务：<code>{{ generation.job.id }}</code></span>
      <el-button text :disabled="generation.sending" @click="act(generation.refresh)">刷新状态</el-button>
    </details>
  </el-card>
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, reactive, ref } from "vue";
import { useNode } from "@vue-flow/core";
import { ElButton, ElCard, ElOption, ElSelect } from "element-plus";
import { IconSparkles, IconArrowUp, IconPlayerStop } from "@tabler/icons-vue";
import { useNodePersistence, type GenerationModel, type ImageConfig } from "@toonflow/nodes-scaffold/nodePersistence";
import { useDatabaseGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { tokensToEditor, editorToTokens } from "@toonflow/node-shared/promptTokens";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import type { NodeInputValue } from "@toonflow/nodes-scaffold/values";
import promptInput from "@toonflow/node-shared/promptInput";
import referenceItem from "@toonflow/node-shared/referenceItem";
import generationSettings from "./generationSettings.vue";

const { node, id } = useNode();
const persistence = useNodePersistence()!;
const generation = reactive(useDatabaseGeneration(id, persistence));
const models = ref<GenerationModel[]>([]);
const loading = ref(false);
let disposed = false;
const { refList, referenceMentions, removeReference, setReferencePreview } = useNodeReferences();
const config = computed(() => node.data.databaseConfig as ImageConfig);
const editorModel = computed(() => tokensToEditor(config.value.promptModel, referenceMentions.value));
const modelKey = computed(() => config.value.model ? JSON.stringify([config.value.model.providerId, config.value.model.modelId]) : "");
const selectedModel = computed(() => models.value.find(model => JSON.stringify([model.providerId, model.modelId]) === modelKey.value));
onMounted(loadModels);
onScopeDispose(() => { disposed = true; });
async function loadModels() {
  if (loading.value) return;
  loading.value = true;
  try { const result = await persistence.listModels(); if (!disposed) models.value = result; }
  catch (error) { if (!disposed) showNodeError(error, "模型读取失败"); }
  finally { loading.value = false; }
}
function selectModel(key: string) {
  const model = models.value.find(model => JSON.stringify([model.providerId, model.modelId]) === key);
  if (!model) return;
  save({ ...config.value, model: { providerId: model.providerId, modelId: model.modelId },
    size: model.imageSizes.includes(config.value.size ?? "") ? config.value.size : model.imageSizes[0] ?? null,
    ratio: model.imageRatios.includes(config.value.ratio ?? "") ? config.value.ratio : model.imageRatios.includes("1:1") ? "1:1" : model.imageRatios[0] ?? null });
}
async function act(action: () => Promise<unknown>) {
  try { await action(); }
  catch (error) { if (!disposed) showNodeError(error, "任务请求失败"); }
}
function save(value: ImageConfig) {
  void persistence.saveConfig(id, { ...value }).catch(error => showNodeError(error, "配置保存失败"));
}
function savePrompt(model: NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>) {
  try { save({ ...config.value, promptModel: editorToTokens(model, referenceMentions.value.map(item => item.id)) }); }
  catch (error) { showNodeError(error, "提示词格式无效"); }
}
function reorder(values: NodeInputValue[]) {
  refList.value = values;
  save({ ...config.value, referenceOrder: { in: values.map(item => encodeURIComponent(JSON.stringify([item.source, item.sourceHandle]))) } });
}
</script>

<style scoped lang="scss" src="@toonflow/node-shared/generationPanel.scss" />
