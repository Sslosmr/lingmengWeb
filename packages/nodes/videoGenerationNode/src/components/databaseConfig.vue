<template>
  <el-card class="promptCard" shadow="never" :bodyStyle="{ padding: '14px 16px 12px' }">
    <referenceItem v-if="refList.length" :modelValue="refList" @update:modelValue="reorder" @remove="removeReference" @preview="setReferencePreview" />
    <p class="referenceHint">{{ modeHint }}</p>
    <promptInput :modelValue="editorModel" :references="referenceMentions" stableReferences expandable @update:modelValue="savePrompt" />
    <div class="promptFooter">
      <el-select class="modelSelect" filterable placement="top-start" :modelValue="modelKey" :loading="loading" :disabled="editingBlocked" aria-label="视频模型"
        placeholder="选择视频模型" noDataText="暂无可用视频模型" @update:modelValue="selectModel" @visible-change="visible => visible && loadModels()">
        <template #prefix><icon-sparkles :size="17" /></template>
        <el-option v-for="model in models" :key="JSON.stringify([model.providerId, model.modelId])"
          :label="model.label" :value="JSON.stringify([model.providerId, model.modelId])" />
      </el-select>
      <generationSettings :duration="config.duration" :resolution="config.resolution" :ratio="config.ratio" :mode="config.mode"
        :modeOptions="modeOptions" :durationOptions="durationOptions" :resolutionOptions="selectedModel?.resolutions ?? []"
        :ratios="['text', 'reference', 'mixed'].includes(config.mode) ? ratioOptions : []" :disabled="!selectedModel || editingBlocked"
        @update:duration="duration => duration !== undefined && save({ ...config, duration })"
        @update:resolution="resolution => save({ ...config, resolution })" @update:ratio="ratio => save({ ...config, ratio })" @update:mode="selectMode">
        <p v-if="selectedModel" class="referenceLimits">
          图片：PNG/JPEG/WebP，单张 ≤ {{ selectedModel.referenceMaxBytes / 1048576 }} MiB，宽高 {{ selectedModel.referenceMinDimension }}～{{ selectedModel.referenceMaxDimension }} 像素，宽高比 {{ selectedModel.referenceMinRatio }}～{{ selectedModel.referenceMaxRatio }}；完整提示词 ≤ {{ selectedModel.maxPromptCharacters }} 字符。
        </p>
      </generationSettings>
      <div class="generationActions">
        <el-button v-if="generation.unknown" type="primary" @click="act(generation.retry)">核实原请求</el-button>
        <el-button v-else-if="generation.generating" class="sendButton" :icon="IconPlayerStop" :loading="generation.sending" :disabled="!generation.job?.canCancel || generation.sending"
          aria-label="取消任务" :title="generation.job?.canCancel ? '取消尚未提交的任务' : '当前模型不支持取消已提交的任务'" @click="act(generation.cancel)" />
        <el-button v-else class="sendButton" :icon="IconArrowUp" :loading="generation.sending" :disabled="editingBlocked || !selectedModel || !!modeError"
          title="生成视频" aria-label="生成视频" @click="act(() => generation.submit(selectedModel!.configVersion))" />
      </div>
    </div>
    <p v-if="modeError" class="validationError" role="status">{{ modeError }}</p>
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
import { useNodePersistence, type VideoConfig, type VideoGenerationModel, type VideoMode } from "@toonflow/nodes-scaffold/nodePersistence";
import type { NodeInputValue } from "@toonflow/nodes-scaffold/values";
import { useDatabaseGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { tokensToEditor, editorToTokens } from "@toonflow/node-shared/promptTokens";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import promptInput from "@toonflow/node-shared/promptInput";
import referenceItem from "@toonflow/node-shared/referenceItem";
import generationSettings from "./generationSettings.vue";

const { node, id } = useNode();
const persistence = useNodePersistence()!;
const generation = reactive(useDatabaseGeneration(id, persistence));
const models = ref<VideoGenerationModel[]>([]);
const loading = ref(false);
let disposed = false;
const modeLabels: Record<VideoMode, string> = { text: "文生视频", firstFrame: "首帧", lastFrame: "尾帧", firstLastFrame: "首尾帧", reference: "图片参考", mixed: "混合参考" };
const { refList, referenceMentions, removeReference, setReferencePreview } = useNodeReferences();
const config = computed(() => node.data.databaseConfig as VideoConfig);
const editorModel = computed(() => tokensToEditor(config.value.promptModel, referenceMentions.value));
const modelKey = computed(() => config.value.model ? JSON.stringify([config.value.model.providerId, config.value.model.modelId]) : "");
const selectedModel = computed(() => models.value.find(model => JSON.stringify([model.providerId, model.modelId]) === modelKey.value));
const modeOptions = computed(() => (selectedModel.value?.modes ?? []).map(value => ({ value, label: modeLabels[value] })));
const durationOptions = computed(() => selectedModel.value
  ? Array.from({ length: selectedModel.value.maxDuration - selectedModel.value.minDuration + 1 }, (_, index) => selectedModel.value!.minDuration + index) : []);
const editingBlocked = computed(() => generation.sending || generation.unknown);
const imageCount = computed(() => refList.value.filter(item => item.dataType === "IMAGE").length);
const videoCount = computed(() => refList.value.filter(item => item.dataType === "VIDEO").length);
const audioCount = computed(() => refList.value.filter(item => item.dataType === "AUDIO").length);
const ratioOptions = computed(() => ["reference", "mixed"].includes(config.value.mode) ? ["adaptive", ...(selectedModel.value?.ratios ?? [])] : selectedModel.value?.ratios ?? []);
const modeHint = computed(() => {
  if (config.value.mode === "text") return "仅使用提示词和文本引用，不接收图片。";
  if (config.value.mode === "firstFrame") return "图片引用作为首帧，画幅随输入图。";
  if (config.value.mode === "lastFrame") return "图片引用作为尾帧，画幅随输入图。";
  if (config.value.mode === "firstLastFrame") return "图片引用按排列顺序作为首帧、尾帧，文本引用不占图片位置；画幅随输入图。";
  if (config.value.mode === "mixed") return "视频须为 50 MB 内的 H.264 MP4，帧率 23.976～60 fps。音频须为 15 MB 内的 WAV / MP3。每段 2～15 秒，视频和音频各最多 3 段，各自总时长最多 15 秒。";
  return "图片引用按排列顺序作为参考图，最多 9 张；超过 2 张时供应商可能收取额外输入费用。";
});
const modeError = computed(() => {
  const count = imageCount.value;
  if (config.value.mode === "mixed") {
    if (!count && !videoCount.value) return "混合参考至少需要一张图片或一段视频。";
    if (count > 9 || videoCount.value > 3 || audioCount.value > 3) return "混合参考最多 9 张图片，视频和音频各最多 3 段。";
    return "";
  }
  if (videoCount.value || audioCount.value) return "音视频引用须使用混合参考模式。";
  if (config.value.mode === "text") return count === 0 ? "" : "文生视频需要移除图片连线，或切换图片模式。";
  if (config.value.mode === "reference") return count >= 1 && count <= 9 ? "" : "图片参考模式需要 1～9 张图片。";
  const required = config.value.mode === "firstLastFrame" ? 2 : 1;
  return count === required ? "" : `当前模式需要 ${required} 张图片，目前连接 ${count} 张。`;
});

onMounted(loadModels);
onScopeDispose(() => { disposed = true; });
async function loadModels() {
  if (loading.value) return;
  loading.value = true;
  try {
    const result = await persistence.listVideoModels();
    if (!disposed) models.value = result;
  } catch (error) {
    if (!disposed) showNodeError(error, "视频模型读取失败");
  } finally {
    loading.value = false;
  }
}
function selectModel(key: string) {
  const model = models.value.find(item => JSON.stringify([item.providerId, item.modelId]) === key);
  if (model) save({ ...config.value, model: { providerId: model.providerId, modelId: model.modelId } });
}
function selectMode(value: string) {
  const mode = selectedModel.value?.modes.find(mode => mode === value);
  if (!mode) return;
  const ratio = mode === "text" && config.value.ratio === "adaptive" ? "16:9" : config.value.ratio;
  save({ ...config.value, mode, ratio });
}
async function act(action: () => Promise<unknown>) {
  try { await action(); }
  catch (error) { if (!disposed) showNodeError(error, "任务请求失败"); }
}
function save(value: VideoConfig) {
  void persistence.saveConfig(id, {
    model: value.model, mode: value.mode, duration: value.duration, resolution: value.resolution, ratio: value.ratio,
    promptModel: value.promptModel, referenceOrder: value.referenceOrder,
  }).catch(error => showNodeError(error, "视频配置保存失败"));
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
