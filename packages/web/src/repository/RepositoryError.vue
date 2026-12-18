<script setup lang="ts">
import { RouterLink } from "vue-router";
import { Button } from "@/components/ui/button";

defineProps<{ repository: string; message: string }>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <div class="notice flex flex-col items-start gap-2">
    <p role="alert">{{ message }}</p>
    <div class="flex flex-wrap gap-2">
      <Button as-child size="sm" variant="outline"><RouterLink :to="{ path: '/setup', query: { step: 'repositories', repository } }">Reconnect repository</RouterLink></Button>
      <Button size="sm" variant="outline" @click="$emit('retry')">Retry refresh</Button>
    </div>
  </div>
</template>
