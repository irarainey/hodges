<script setup lang="ts">
import PullWorkspace from "./PullWorkspace.vue";
import { usePullWorkspace } from "./pull-workspace";
import { useWorkspace } from "./workspace";

const props = defineProps<{ repository: string }>();
const workspace = useWorkspace();
const controller = usePullWorkspace(props.repository);
</script>

<template>
  <PullWorkspace v-if="workspace.selectedRepository === repository" :controller="controller" />
</template>
