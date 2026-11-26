<script setup lang="ts">
import { Clock3, LoaderCircle } from "@lucide/vue";

defineProps<{ queued?: boolean }>();
</script>

<template>
  <span class="review-progress" role="status">
    <Clock3 v-if="queued" aria-hidden="true" />
    <LoaderCircle v-else class="motion-safe:animate-spin" aria-hidden="true" />
    {{ queued ? "Queued" : "Reviewing…" }}
  </span>
</template>
