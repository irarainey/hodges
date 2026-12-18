<script setup lang="ts">
import { GitBranch, GitPullRequest } from "@lucide/vue";

defineProps<{ title: string; message: string; selected: boolean; branch?: boolean; reviewFailed?: boolean }>();
defineEmits<{ open: [] }>();
</script>

<template>
  <li>
    <button type="button" class="queue-item block w-full cursor-pointer text-left" :class="{ 'is-selected': selected }"
      :aria-pressed="selected" :title="message" @click="$emit('open')">
      <span class="pull-row">
        <component :is="branch ? GitBranch : GitPullRequest" aria-hidden="true" class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <strong class="min-w-0" :class="{ 'font-mono': branch }">{{ title }}</strong>
      </span>
      <span class="queue-assessment">
        <span role="alert" class="notice">{{ reviewFailed ? "Review failed" : "Unavailable" }}. Open for details.</span>
      </span>
    </button>
  </li>
</template>
