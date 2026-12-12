<script setup lang="ts">
import { type FileRiskFilter, fileRiskOptions } from "@workspace/core/workspace-preferences";
import { computed, ref, watch } from "vue";
import { Button } from "@/components/ui/button";

const props = defineProps<{ filter: FileRiskFilter; disabled: boolean; matchCount: number; total: number }>();
const emit = defineEmits<{ apply: [filter: FileRiskFilter] }>();
const draft = ref(props.filter);
watch(() => props.filter, value => { draft.value = value; });
const match = computed<keyof typeof fileRiskOptions>({
  get: () => draft.value.endsWith("+") ? "minimum" : "exact",
  set: (type) => {
    const options = fileRiskOptions[type];
    const target = type === "minimum" ? `${draft.value}+` : draft.value.slice(0, -1);
    draft.value = options.find(option => option.value === target)?.value ?? options[0].value;
  },
});
</script>

<template>
  <form class="ms-auto flex items-center gap-1 pb-2 text-xs" aria-label="File risk filter" @submit.prevent="emit('apply', draft)">
    <span v-if="filter !== 'all'" role="status" title="Matching files" class="muted me-2 whitespace-nowrap tabular-nums">
      <span class="sr-only @min-[32rem]:not-sr-only">Matching files: </span>{{ matchCount }} of {{ total }}
    </span>
    <select v-model="match" class="select-control" aria-label="Risk match type" :disabled="disabled">
      <option value="exact">Exactly</option>
      <option value="minimum">At least</option>
    </select>
    <select v-model="draft" class="select-control" aria-label="Risk level" :disabled="disabled">
      <option v-for="option in fileRiskOptions[match]" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
    <Button type="submit" size="xs" class="ms-2" :disabled="disabled || draft === filter">Filter</Button>
  </form>
</template>
