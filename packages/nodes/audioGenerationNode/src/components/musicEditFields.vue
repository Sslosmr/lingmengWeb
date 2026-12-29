<template>
  <div class="musicEditFields">
    <el-input v-if="'instruction' in edit" :modelValue="edit.instruction" type="textarea" :maxlength="4000"
      :disabled="disabled" aria-label="音乐编辑指令" placeholder="描述希望修改的音乐内容" @update:modelValue="value => update('instruction', value)" />
    <label v-if="edit.action === 'extend' || edit.action === 'replace'">
      {{ edit.action === "extend" ? "续写起点（秒）" : "开始时间（秒）" }}
      <el-input-number :modelValue="edit.start" :min="0" :max="3600" :precision="2" :disabled="disabled"
        @update:modelValue="value => update('start', value)" />
    </label>
    <label v-if="edit.action === 'extend'">
      续写时长（秒）
      <el-input-number :modelValue="edit.length" :min="0.01" :max="164" :precision="2" :disabled="disabled"
        @update:modelValue="value => update('length', value)" />
    </label>
    <label v-if="edit.action === 'replace'">
      结束时间（秒）
      <el-input-number :modelValue="edit.end" :min="0.01" :max="3600" :precision="2" :disabled="disabled"
        @update:modelValue="value => update('end', value)" />
    </label>
    <label v-if="edit.action === 'cover'">
      改编强度
      <el-input-number :modelValue="edit.strength" :min="0" :max="1" :step="0.1" :precision="2" :disabled="disabled"
        @update:modelValue="value => update('strength', value)" />
    </label>
    <label v-if="edit.action === 'convert'">
      转出格式
      <el-select :modelValue="edit.format" :disabled="disabled" aria-label="转出格式" @update:modelValue="value => update('format', value)">
        <el-option label="WAV" value="wav" />
        <el-option label="MP3" value="mp3" />
      </el-select>
    </label>
  </div>
</template>

<script setup lang="ts">
import { ElInput, ElInputNumber, ElOption, ElSelect } from "element-plus";
import type { MusicEdit } from "@toonflow/nodes-scaffold/nodePersistence";

defineProps<{ disabled: boolean }>();
const edit = defineModel<MusicEdit>({ required: true });
function update(field: "instruction" | "start" | "length" | "end" | "strength" | "format", value: string | number | undefined) {
  if (value !== undefined && field in edit.value) edit.value = { ...edit.value, [field]: value };
}
</script>

<style scoped lang="scss">
.musicEditFields {
  display: grid;
  gap: 8px;
  label { display: grid; grid-template-columns: 140px 1fr; align-items: center; font-size: 12px; }
}
</style>
