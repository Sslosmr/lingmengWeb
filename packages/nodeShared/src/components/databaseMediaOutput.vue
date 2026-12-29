<template>
  <mediaHistory v-if="mediaType !== 'audio'" :mediaType="mediaType" :current="current" :disabled="disabled || upload.status !== 'idle'" />
  <template v-if="upload.status === 'unknown' || upload.status === 'ready'">
    <el-button text :title="upload.error" :disabled="disabled" @click.stop="run(() => persistence.retryAssetUpload(id))">
      {{ upload.status === 'unknown' ? '核实原上传' : '重新绑定素材' }}
    </el-button>
    <el-button v-if="upload.status === 'ready'" text @click.stop="run(() => persistence.discardAssetUpload(id))">保留当前结果</el-button>
  </template>
  <el-button v-else :icon="IconTransfer" :loading="upload.status !== 'idle'" :disabled="disabled" text :title="label" :aria-label="label" @click.stop="fileInput?.click()">{{ label }}</el-button>
  <input ref="fileInput" type="file" :accept="accept[mediaType]" hidden :aria-label="label" :disabled="disabled || upload.status !== 'idle'" @change="replaceOutput" />
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef } from "vue";
import { useNode } from "@vue-flow/core";
import { ElButton } from "element-plus";
import { IconTransfer } from "@tabler/icons-vue";
import { useNodePersistence, type AssetUploadState } from "@toonflow/nodes-scaffold/nodePersistence";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import mediaHistory from "./mediaHistory.vue";
import { showNodeError } from "../showNodeError";

const props = defineProps<{ mediaType: "image" | "video" | "audio"; current?: NodeMediaValue; disabled?: boolean }>();
const { id } = useNode();
const persistence = useNodePersistence()!;
const fileInput = ref<HTMLInputElement>();
const upload = shallowRef<AssetUploadState>({ status: "idle", error: "" });
const mediaLabels = { image: "图片", video: "视频", audio: "音频" };
const accept = { image: "image/png,image/jpeg,image/webp", video: "video/mp4,video/webm", audio: ".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4" };
const label = computed(() => `替换${mediaLabels[props.mediaType]}`);
onScopeDispose(persistence.subscribeAssetUpload(id, state => { upload.value = state; }));

function replaceOutput(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || props.disabled || upload.value.status !== "idle") return;
  void run(() => persistence.uploadAsset(id, props.mediaType, file));
}

async function run(action: () => void | Promise<void>) {
  try { await action(); }
  catch (error) { showNodeError(error, `${label.value}失败`); }
}
</script>
