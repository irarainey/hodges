<script setup lang="ts">
import { parseRepository } from "@workspace/core/repositories";
import { computed } from "vue";
import { repositoryProviders } from "./provider-presentation";

const props = defineProps<{ url: string; showProvider?: boolean }>();
const repo = computed(() => parseRepository(props.url));
const provider = computed(() => repositoryProviders[repo.value.provider].name);
</script>

<template>
  <span class="repo-label" :title="`${provider}: ${repo.label}`">
    <span class="provider-icon" :data-provider="repo.provider" aria-hidden="true"></span>
    <span class="truncate">{{ repo.label }}</span>
    <small :class="showProvider ? 'provider-name' : 'sr-only'">{{ provider }}</small>
  </span>
</template>

<style scoped>
.repo-label {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}
.provider-icon {
  flex: none;
  width: 1rem;
  height: 1rem;
  background: currentColor;
  mask: url("@vscode/codicons/src/icons/github-inverted.svg?no-inline") center / contain no-repeat;
}
.provider-icon[data-provider="azure"] {
  background: light-dark(#0069ae, #65b9ef);
  mask-image: url("@vscode/codicons/src/icons/azure-devops.svg?no-inline");
}
.provider-icon[data-provider="gitlab"] {
  background: url("./gitlab.svg?no-inline") center / contain no-repeat;
  mask: none;
}
.provider-name {
  flex: none;
  color: var(--muted-foreground);
}
</style>
