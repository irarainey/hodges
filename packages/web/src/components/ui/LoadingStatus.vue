<script setup lang="ts">
import { LoaderCircle } from "@lucide/vue";
</script>

<template>
  <p role="status" class="flex items-center gap-2">
    <LoaderCircle aria-hidden="true" class="size-4 shrink-0 motion-safe:animate-spin" />
    <slot />
  </p>
</template>
