<script setup lang="ts">
import { usePullWorkspace } from "../review/pull-workspace";
import { useWorkspace } from "../stores/workspace";
import PullWorkspace from "./PullWorkspace.vue";

const props = defineProps<{ repository: string }>();
const workspace = useWorkspace();
const controller = usePullWorkspace(props.repository);
</script>

<template>
  <PullWorkspace v-if="workspace.selectedRepository === repository" :controller="controller" />
</template>
