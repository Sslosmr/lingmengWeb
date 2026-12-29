<template>
  <span ref="element" class="mentionThumbnail" aria-hidden="true">
    <video v-if="previewUrl && !failed && thumbnail?.mimeType.startsWith('video/')" :src="previewUrl" preload="metadata" muted playsinline @error="failed = true" />
    <img v-else-if="previewUrl && !failed" :src="previewUrl" alt="" draggable="false" @error="failed = true" />
    <slot v-else />
  </span>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { useDatabaseInputProject } from "./databaseInputs";

const props = defineProps<{ thumbnail?: { url: string; mimeType: string }; directory?: string; projectId?: string; globalAsset?: boolean }>();
const databaseProject = useDatabaseInputProject();
const element = ref<HTMLElement>();
const inView = ref(false);
const previewUrl = ref("");
const failed = ref(false);
let observer: IntersectionObserver | undefined;

onMounted(() => {
  observer = new IntersectionObserver(([entry]) => { inView.value = !!entry?.isIntersecting; });
  if (element.value) observer.observe(element.value);
});
onBeforeUnmount(() => observer?.disconnect());

watch([inView, () => props.thumbnail?.url, () => props.thumbnail?.mimeType, () => props.directory, () => props.globalAsset, () => props.projectId], async ([visible, path, mimeType, directory, globalAsset, projectId], _old, onCleanup) => {
  previewUrl.value = "";
  failed.value = false;
  if (!visible || !path) return;
  if (globalAsset) {
    previewUrl.value = `/api/assets/read?path=${encodeURIComponent(path)}`;
    return;
  }
  if (!directory && !projectId) return;
  let cancelled = false;
  // ACT: 仅加载可见项并复用文件缓存；视频仍读取完整 Blob，大文件可改为服务端缩略图。
  const session = databaseProject?.sessions.values().next().value;
  let preview;
  if (projectId) preview = session?.persistence.acquireAssetUrl(path);
  else if (directory) preview = useWorkspaceFiles(directory).acquireUrl(path, mimeType);
  if (!preview) return;
  onCleanup(() => { cancelled = true; preview.release(); });
  try {
    const url = await preview.url;
    if (!cancelled) previewUrl.value = url;
  } catch {
    if (!cancelled) failed.value = true;
  }
});
</script>

<style scoped lang="scss">
.mentionThumbnail {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  overflow: hidden;
  border-radius: 5px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);

  img, video { width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
}
</style>
