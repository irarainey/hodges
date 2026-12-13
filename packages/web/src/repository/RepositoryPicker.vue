<script setup lang="ts">
import { Check, ChevronDown } from "@lucide/vue";
import { parseRepository } from "@workspace/core/repositories";
import {
  SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectPortal,
  SelectRoot, SelectTrigger, SelectValue, SelectViewport,
} from "reka-ui";
import { ref } from "vue";
import RepositoryLabel from "./RepositoryLabel.vue";

defineProps<{ repositories: string[]; id?: string; popupContainer?: HTMLElement }>();
const selected = defineModel<string>({ required: true });
const open = ref(false);
</script>

<template>
  <SelectRoot v-model="selected" v-model:open="open">
    <SelectTrigger :id="id" class="select-control repo-trigger" aria-label="Repository">
      <SelectValue class="min-w-0"><RepositoryLabel :url="selected" /></SelectValue>
      <ChevronDown aria-hidden="true" class="ml-auto size-4 shrink-0" />
    </SelectTrigger>
    <SelectPortal :to="popupContainer">
      <div class="repo-picker-layer">
        <SelectContent position="popper" position-strategy="absolute" align="start" :side-offset="4" :collision-boundary="popupContainer" :collision-padding="6"
          class="repo-options" aria-label="Repositories" @escape-key-down.prevent="open = false">
          <SelectViewport>
            <SelectItem v-for="url in repositories" :key="url" :value="url" :text-value="parseRepository(url).label" class="repo-option">
              <SelectItemText class="min-w-0"><RepositoryLabel :url="url" show-provider /></SelectItemText>
              <SelectItemIndicator class="ml-auto"><Check aria-hidden="true" class="size-4" /></SelectItemIndicator>
            </SelectItem>
          </SelectViewport>
        </SelectContent>
      </div>
    </SelectPortal>
  </SelectRoot>
</template>

<style scoped>
.repo-trigger,
.repo-option {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.8rem;
}
.repo-trigger {
  flex: 1;
  min-width: 0;
}
.repo-picker-layer {
  /* Give the portalled popup a positioning parent that shares the UI zoom. */
  position: absolute;
  inset: 0;
  z-index: 10;
  pointer-events: none;
}
.repo-picker-layer :deep(.repo-options) {
  pointer-events: auto;
  min-width: var(--reka-select-trigger-width);
  max-width: var(--reka-select-content-available-width);
  max-height: var(--reka-select-content-available-height);
  overflow-y: auto;
  padding: 0.25rem;
  border: 1px solid var(--border);
  border-radius: 0.4rem;
  color: var(--foreground);
  background: var(--panel);
  box-shadow: 0 0.4rem 1rem #0003;
}
.repo-option {
  padding: 0.4rem 0.5rem;
  border-radius: 0.25rem;
  cursor: pointer;
}
.repo-option[data-highlighted] {
  background: var(--selected);
  outline: none;
}
</style>
