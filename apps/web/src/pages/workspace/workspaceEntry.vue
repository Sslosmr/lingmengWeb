<template>
  <databaseWorkspace v-if="project?.mode === 'database'" :key="project.projectId" :projectId="project.projectId" />
  <fileWorkspace v-else />
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useWorkspaceStore } from "@/stores/workspace";
import databaseWorkspace from "./databaseWorkspace.vue";
import fileWorkspace from "./index.vue";

const { project } = storeToRefs(useWorkspaceStore());
</script>
