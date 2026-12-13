<script setup lang="ts">
import type { PullSort } from "@workspace/core/workspace-preferences";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { useRequestTerms } from "../../repository/provider-presentation";
import { pullSortOptions } from "./list-sort";

const props = defineProps<{ expanded: boolean; sort: PullSort; saving: boolean; error: string }>();
const emit = defineEmits<{ change: [sort: PullSort] }>();
const draft = ref({ ...props.sort });
const terms = useRequestTerms();
watch([() => props.sort.field, () => props.sort.direction], ([field, direction]) => { draft.value = { field, direction }; });
</script>

<template>
  <fieldset class="mx-3 min-w-0 text-xs" :disabled="saving" :aria-label="`${terms.title} sorting`">
    <form v-show="expanded" id="pull-sort-options" class="compact-select-row flex flex-wrap items-center gap-x-3 gap-y-1 py-2" :aria-label="`Set ${terms.noun} order`" @submit.prevent="emit('change', { ...draft })">
      <select v-model="draft.field" class="select-control" aria-label="Sort by" @change="draft.field === 'updated' && (draft.direction = 'ascending')">
        <option v-for="(option, key) in pullSortOptions" :key="key" :value="key">{{ option.label }}</option>
      </select>
      <select v-model="draft.direction" class="select-control" aria-label="Sort direction">
        <option value="ascending">{{ pullSortOptions[draft.field].ascending }}</option>
        <option value="descending">{{ pullSortOptions[draft.field].descending }}</option>
      </select>
      <Button type="submit" size="xs" class="ml-auto" :disabled="draft.field === sort.field && draft.direction === sort.direction">Apply sort</Button>
    </form>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </fieldset>
</template>
