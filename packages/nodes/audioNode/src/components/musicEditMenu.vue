<template>
  <el-dropdown v-if="persistence?.createMusicEdit" trigger="click" :disabled="disabled || creating" @command="create">
    <el-button :icon="IconMusicBolt" :loading="creating" :disabled="disabled" text>Flow Music 编辑</el-button>
    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item v-for="option in options" :key="option.edit.action" :command="option">{{ option.label }}</el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu } from "element-plus";
import { IconMusicBolt } from "@tabler/icons-vue";
import { useNodePersistence, type MusicEdit } from "@toonflow/nodes-scaffold/nodePersistence";
import { placeMediaNodes } from "@toonflow/node-shared/mediaNodeLayout";
import { showNodeError } from "@toonflow/node-shared/showNodeError";

const props = defineProps<{ disabled?: boolean }>();
const persistence = useNodePersistence();
const { node } = useNode();
const { getNodes, nodeTypes } = useVueFlow();
const creating = ref(false);
const options: { label: string; edit: MusicEdit }[] = [
  { label: "续写", edit: { action: "extend", start: 0, length: 30, instruction: "" } },
  { label: "Cover 改编", edit: { action: "cover", strength: 0.5, instruction: "" } },
  { label: "片段替换", edit: { action: "replace", start: 0, end: 1, instruction: "" } },
  { label: "转出 WAV / MP3", edit: { action: "convert", format: "wav" } },
  { label: "人声与伴奏分轨", edit: { action: "stems" } },
];

async function create(option: typeof options[number]) {
  if (!persistence?.createMusicEdit || props.disabled || creating.value) return;
  creating.value = true;
  try {
    if (!nodeTypes?.value?.["remote-audioGenerationNode"]) throw new Error("请先启用音频生成节点插件");
    const rect = (item: typeof node) => ({ ...item.computedPosition, width: item.dimensions.width || 360, height: item.dimensions.height || 300 });
    const [position] = placeMediaNodes(rect(node), getNodes.value.map(rect), [{ width: 342, height: 240 }]);
    const label = Array.from(`${node.data.label || "音乐"} · ${option.label}`).slice(0, 200).join("");
    await persistence.createMusicEdit(node.id, label, position!, option.edit);
  } catch (error) {
    showNodeError(error, "音乐编辑节点创建失败");
  } finally { creating.value = false; }
}
</script>
