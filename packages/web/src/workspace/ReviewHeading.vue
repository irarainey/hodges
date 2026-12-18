<script setup lang="ts">
import { ArrowRight, GitBranch, GitPullRequest } from "@lucide/vue";
import { parseRepository } from "@workspace/core/repositories";
import { computed } from "vue";

const props = defineProps<{ repository: string; title: string; source?: string; target?: string; branch?: boolean }>();
const repo = computed(() => parseRepository(props.repository));
</script>

<template>
  <header class="pr-heading">
    <h2 class="min-w-0 wrap-anywhere">{{ title }}</h2>
    <div class="crumb">
      <GitBranch v-if="branch" aria-hidden="true" /><GitPullRequest v-else aria-hidden="true" />
      <a :href="repo.url" target="_blank" rel="noopener noreferrer" class="text-primary underline underline-offset-2">{{ repo.label }}</a>
      <template v-if="$slots.reference"><span aria-hidden="true">/</span><slot name="reference" /></template>
    </div>
    <slot name="metadata" />
    <p v-if="source" class="branches">
      <span class="inline-flex min-w-0 flex-wrap items-center gap-1">
        <GitBranch aria-hidden="true" /><span class="sr-only">From branch</span><code>{{ source }}</code>
        <template v-if="target"><ArrowRight aria-hidden="true" /><span class="sr-only">to branch</span><code>{{ target }}</code></template>
      </span>
      <span v-if="$slots.flags" class="branch-flags inline-flex min-w-0 flex-wrap justify-end gap-1 self-start"><slot name="flags" /></span>
    </p>
  </header>
</template>
