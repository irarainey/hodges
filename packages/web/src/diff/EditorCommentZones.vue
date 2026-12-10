<script setup lang="ts">
import type { CommentZones } from "./editor/notes";
import UserComments from "./UserComments.vue";

defineProps<{ zones: CommentZones }>();
</script>

<template>
  <Teleport v-for="[target, group] in zones" :key="group[0].id" :to="target">
    <UserComments :comments="group" />
  </Teleport>
</template>
