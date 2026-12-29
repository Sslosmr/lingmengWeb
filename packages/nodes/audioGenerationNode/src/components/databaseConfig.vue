<template>
  <el-card class="promptCard" shadow="never" :bodyStyle="{ padding: '14px 16px 12px' }">
    <section v-if="speechConfig" class="textSection" aria-label="朗读正文">
      <referenceItem v-if="styleList.length" :modelValue="styleList" @remove="removeStyleReference" @preview="previewStyleReference" />
      <p v-else class="inputHint">连接一个含正文的文本节点。</p>
      <p v-if="speechModel" class="inputHint">{{ speechModel.label }} · 最多 {{ speechModel.maxCharacters }} 个计费字符，汉字按 2 个计。</p>
      <p v-else-if="!loading" class="inputHint">请在后端配置 DeepSeek 官方文本模型，朗读会复用其密钥。</p>
    </section>
    <section v-if="musicEditConfig" class="textSection" aria-label="Flow Music 编辑">
      <referenceItem v-if="styleList.length" :modelValue="styleList" @remove="removeStyleReference" @preview="previewStyleReference" />
      <p class="inputHint">来源须为当前账号生成的 Flow Music 音频。</p>
      <musicEditFields :modelValue="musicEditConfig.edit" :disabled="editingBlocked" @update:modelValue="saveMusicEdit" />
    </section>
    <section v-if="basicMusic" class="textSection" aria-label="音乐风格">
      <p class="sectionLabel">音乐风格</p>
      <referenceItem v-if="styleList.length" :modelValue="styleList" @update:modelValue="values => reorder(values, 'in')" @remove="removeStyleReference" @preview="previewStyleReference" />
      <promptInput :modelValue="styleEditor" :references="styleMentions" stableReferences expandable placeholder="描述音乐风格、配器和情绪"
        @update:modelValue="saveStyle" />
    </section>
    <section v-if="basicMusic" class="textSection" aria-label="歌词">
      <p class="sectionLabel">歌词</p>
      <referenceItem v-if="lyricsList.length" :modelValue="lyricsList" @update:modelValue="values => reorder(values, 'lyrics')" @remove="removeLyricsReference" @preview="previewLyricsReference" />
      <promptInput :modelValue="lyricsEditor" :references="lyricsMentions" stableReferences expandable placeholder="输入歌词或连接歌词文本节点"
        @update:modelValue="saveLyrics" />
    </section>
    <p v-if="basicMusic" class="inputHint">风格和歌词至少填写一项；文本节点请连接对应端口。</p>
    <div class="promptFooter">
      <el-select v-if="speechConfig" class="modelSelect" :modelValue="speechConfig.voice" :loading="loading" :disabled="editingBlocked || !speechModel"
        aria-label="DeepSeek TTS 音色" @update:modelValue="selectVoice" @visible-change="visible => visible && loadModels()">
        <el-option v-for="voice in speechModel?.voices" :key="voice.id" :label="voice.label" :value="voice.id" />
      </el-select>
      <el-select v-else-if="basicMusic" class="modelSelect" filterable placement="top-start" :modelValue="modelKey" :loading="loading" :disabled="editingBlocked" aria-label="音乐生成模型"
        placeholder="选择音乐模型" noDataText="暂无可用音乐模型" @update:modelValue="selectModel" @visible-change="visible => visible && loadModels()">
        <template #prefix><icon-music-bolt :size="17" /></template>
        <el-option v-for="model in models" :key="JSON.stringify([model.providerId, model.modelId])"
          :label="model.label" :value="JSON.stringify([model.providerId, model.modelId])" />
      </el-select>
      <el-popover v-if="basicMusic" v-model:visible="settingsVisible" trigger="click" placement="top-start" width="min(380px, calc(100vw - 24px))"
        :disabled="editingBlocked" :showArrow="false" :popperStyle="{ padding: '16px' }">
        <template #reference>
          <el-button class="settingsButton" text size="small" :disabled="editingBlocked" :aria-expanded="settingsVisible" aria-label="音乐生成设置">
            <icon-adjustments-horizontal :size="15" aria-hidden="true" />
            <span>目标 {{ config.length }}秒{{ config.bpm ? ` · ${config.bpm} BPM` : '' }}</span>
            <component :is="settingsVisible ? IconChevronDown : IconChevronUp" :size="14" aria-hidden="true" />
          </el-button>
        </template>
        <div class="generationSettings nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @wheel.stop>
          <div class="settingsHeader"><icon-adjustments-horizontal :size="17" aria-hidden="true" /><span>音乐参数</span></div>
          <div class="settingsFields">
            <label class="settingField"><span class="fieldLabel">标题</span>
              <el-input :modelValue="config.title" :disabled="editingBlocked" :maxlength="200" clearable placeholder="可选" aria-label="歌曲标题"
                @update:modelValue="title => save({ ...config, title })" />
            </label>
            <label class="settingField"><span class="fieldLabel">目标时长</span>
              <el-input-number :modelValue="config.length" :min="selectedModel?.minDuration ?? 1" :max="selectedModel?.maxDuration ?? 240" :precision="0"
                :disabled="editingBlocked" aria-label="音乐目标时长（秒）" @update:modelValue="length => length !== undefined && save({ ...config, length })" />
              <span class="fieldUnit">秒</span>
            </label>
            <label class="settingField"><span class="fieldLabel">BPM</span>
              <el-input-number :modelValue="config.bpm ?? undefined" :min="1" :max="Number.MAX_SAFE_INTEGER" :precision="0" :disabled="editingBlocked"
                placeholder="可选" aria-label="音乐 BPM" @update:modelValue="bpm => save({ ...config, bpm: bpm ?? null })" />
            </label>
            <label class="settingField"><span class="fieldLabel">种子</span>
              <el-input :modelValue="config.seed ?? ''" :maxlength="200" :disabled="editingBlocked" clearable placeholder="可选" aria-label="音乐随机种子"
                @update:modelValue="seed => save({ ...config, seed: seed || null })" />
            </label>
          </div>
          <p class="referenceLimits">风格和歌词每项展开后最多 {{ (selectedModel?.textMaxBytes ?? 65536) / 1024 }} KiB。模型实际时长可能明显偏离目标值，播放器显示实际长度。</p>
        </div>
      </el-popover>
      <div class="generationActions">
        <el-button v-if="generation.unknown" type="primary" @click="act(generation.retry)">核实原请求</el-button>
        <el-button v-else-if="generation.generating" class="sendButton" :icon="IconPlayerStop" :loading="generation.sending" :disabled="!generation.job?.canCancel || generation.sending"
          aria-label="取消任务" :title="generation.job?.canCancel ? '取消尚未提交的任务' : '当前模型不支持取消已提交的任务'" @click="act(generation.cancel)" />
        <el-button v-else class="sendButton" :icon="IconArrowUp" :loading="generation.sending" :disabled="editingBlocked || modelVersion === undefined || !hasInput"
          :title="generateLabel" :aria-label="generateLabel" @click="submit" />
        <el-button v-if="generation.job?.archiveAvailable" text :loading="downloading" @click="downloadStems">下载分轨 ZIP</el-button>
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
import { ElButton, ElCard, ElInput, ElInputNumber, ElOption, ElPopover, ElSelect } from "element-plus";
import { IconMusicBolt, IconArrowUp, IconPlayerStop, IconAdjustmentsHorizontal, IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import { useNodePersistence, type AudioConfig, type AudioGenerationModel, type MusicEdit, type MusicEditConfig, type SpeechConfig, type SpeechModel } from "@toonflow/nodes-scaffold/nodePersistence";
import type { NodeInputValue } from "@toonflow/nodes-scaffold/values";
import { useDatabaseGeneration } from "@toonflow/node-shared/useNodeGeneration";
import { useNodeReferences } from "@toonflow/node-shared/useNodeReferences";
import { tokensToEditor, editorToTokens } from "@toonflow/node-shared/promptTokens";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import promptInput from "@toonflow/node-shared/promptInput";
import referenceItem from "@toonflow/node-shared/referenceItem";
import musicEditFields from "./musicEditFields.vue";

const { node, id } = useNode();
const persistence = useNodePersistence()!;
const generation = reactive(useDatabaseGeneration(id, persistence));
const models = ref<AudioGenerationModel[]>([]);
const speechModel = ref<SpeechModel>();
const loading = ref(false);
const settingsVisible = ref(false);
const downloading = ref(false);
let disposed = false;
const config = computed(() => node.data.databaseConfig as AudioConfig);
const speechConfig = computed(() => {
  const value = node.data.databaseConfig as AudioConfig | SpeechConfig | MusicEditConfig;
  return "mode" in value && value.mode === "speech" ? value : undefined;
});
const musicEditConfig = computed(() => {
  const value = node.data.databaseConfig as AudioConfig | SpeechConfig | MusicEditConfig;
  return "mode" in value && value.mode === "musicEdit" ? value : undefined;
});
const basicMusic = computed(() => !speechConfig.value && !musicEditConfig.value);
const generateLabel = computed(() => speechConfig.value ? "生成语音" : musicEditConfig.value ? "提交 Flow Music 编辑" : "生成音乐");
const { refList: styleList, referenceMentions: styleMentions, removeReference: removeStyleReference, setReferencePreview: previewStyleReference } = useNodeReferences();
const { refList: lyricsList, referenceMentions: lyricsMentions, removeReference: removeLyricsReference, setReferencePreview: previewLyricsReference } = useNodeReferences("lyrics");
const styleEditor = computed(() => tokensToEditor(config.value.promptModel, styleMentions.value));
const lyricsEditor = computed(() => tokensToEditor(config.value.lyricsModel, lyricsMentions.value));
const modelKey = computed(() => config.value.model ? JSON.stringify([config.value.model.providerId, config.value.model.modelId]) : "");
const selectedModel = computed(() => models.value.find(model => JSON.stringify([model.providerId, model.modelId]) === modelKey.value));
const modelVersion = computed(() => speechConfig.value ? speechModel.value?.configVersion
  : musicEditConfig.value ? models.value.find(model => model.modelId === "flowmusic")?.configVersion : selectedModel.value?.configVersion);
const editingBlocked = computed(() => generation.sending || generation.unknown);
const hasInput = computed(() => {
  if (speechConfig.value) return styleList.value.some(item => item.dataType === "STRING" && !!item.value?.trim());
  const edit = musicEditConfig.value?.edit;
  if (edit) return styleList.value.some(item => item.dataType === "AUDIO" && !!item.value?.assetId)
    && (!("instruction" in edit) || !!edit.instruction.trim()) && (edit.action !== "replace" || edit.end > edit.start);
  if (styleList.value.length || lyricsList.value.length) return true;
  return [...config.value.promptModel, ...config.value.lyricsModel].some(line => line.some(token => token.type === "text" && !!token.text.trim()));
});

onMounted(loadModels);
onScopeDispose(() => { disposed = true; });
async function loadModels() {
  if (loading.value) return;
  loading.value = true;
  try {
    if (speechConfig.value) {
      const [result] = await persistence.listSpeechModels();
      if (!disposed) speechModel.value = result;
      return;
    }
    const result = await persistence.listAudioModels();
    if (!disposed) models.value = result;
  } catch (error) {
    if (!disposed) showNodeError(error, "音频模型读取失败");
  } finally {
    loading.value = false;
  }
}
function selectVoice(voice: SpeechConfig["voice"]) {
  if (!speechModel.value?.voices.some(item => item.id === voice)) return;
  void act(() => persistence.saveConfig(id, { mode: "speech", voice }));
}
function saveMusicEdit(edit: MusicEdit) {
  void act(() => persistence.saveConfig(id, { mode: "musicEdit", edit }));
}
async function downloadStems() {
  const job = generation.job;
  if (!job?.archiveAvailable || !persistence.readGenerationArchive || downloading.value) return;
  downloading.value = true;
  try {
    const blob = await persistence.readGenerationArchive(job.id);
    if (disposed) return;
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    link.href = url;
    link.download = `flowMusicStems-${job.id}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    if (!disposed) showNodeError(error, "分轨归档下载失败");
  } finally { downloading.value = false; }
}
function submit() {
  const version = modelVersion.value;
  if (version !== undefined) void act(() => generation.submit(version));
}
function selectModel(key: string) {
  const model = models.value.find(item => JSON.stringify([item.providerId, item.modelId]) === key);
  if (model) save({ ...config.value, model: { providerId: model.providerId, modelId: model.modelId } });
}
async function act(action: () => Promise<unknown>) {
  try { await action(); }
  catch (error) { if (!disposed) showNodeError(error, "音频任务请求失败"); }
}
function save(value: AudioConfig) {
  void persistence.saveConfig(id, {
    model: value.model, title: value.title, bpm: value.bpm, length: value.length, seed: value.seed,
    promptModel: value.promptModel, lyricsModel: value.lyricsModel, referenceOrder: value.referenceOrder,
  }).catch(error => showNodeError(error, "音乐配置保存失败"));
}
type EditorModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
function saveStyle(model: EditorModel) {
  try { save({ ...config.value, promptModel: editorToTokens(model, styleMentions.value.map(item => item.id)) }); }
  catch (error) { showNodeError(error, "音乐风格格式无效"); }
}
function saveLyrics(model: EditorModel) {
  try { save({ ...config.value, lyricsModel: editorToTokens(model, lyricsMentions.value.map(item => item.id)) }); }
  catch (error) { showNodeError(error, "歌词格式无效"); }
}
function reorder(values: NodeInputValue[], handle: "in" | "lyrics") {
  if (handle === "in") styleList.value = values;
  else lyricsList.value = values;
  save({ ...config.value, referenceOrder: {
    ...config.value.referenceOrder, [handle]: values.map(item => encodeURIComponent(JSON.stringify([item.source, item.sourceHandle]))),
  } });
}
</script>

<style scoped lang="scss" src="@toonflow/node-shared/generationPanel.scss" />

<style scoped lang="scss">
.promptCard {
  .textSection {
    & + .textSection { margin-top: 12px; }
    .sectionLabel { margin: 0 0 6px; font-size: 12px; color: var(--el-text-color-secondary); }
  }
  .promptFooter .settingsButton { flex-shrink: 0; :deep(> span) { gap: 6px; } }
}
.generationSettings {
  text-align: left;
  .settingsHeader {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 12px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    font-size: 13px;
    font-weight: 600;
  }
  .settingsFields {
    display: flex;
    flex-direction: column;
    gap: 14px;
    .settingField {
      display: flex;
      align-items: center;
      gap: 12px;
      .fieldLabel { flex: 0 0 60px; color: var(--el-text-color-secondary); font-size: 12px; }
      .el-input, .el-input-number { flex: 1; min-width: 0; }
      .fieldUnit { font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }
}
</style>
