<script setup lang="ts">
import type { DiffAnnotation } from "../diff/annotations";
import CopyButton from "./CopyButton.vue";

defineProps<{ note: DiffAnnotation }>();
</script>

<template>
  <div class="diff-note" :data-note="note.id" tabindex="-1">
    <p class="min-w-0 cursor-text select-text"><strong>{{ note.location }} · {{ note.title }}</strong> {{ note.comment }}</p>
    <CopyButton :text="note.comment" :label="`Copy comment at ${note.location}`" />
  </div>
</template>
