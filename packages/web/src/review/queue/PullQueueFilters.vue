<script setup lang="ts">
import { X } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { type PullFilterTag, riskFilterOptions } from "@workspace/core/workspace-preferences";
import { computed, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRequestTerms } from "../../repository/provider-presentation";

const props = defineProps<{ expanded: boolean; items: PullSummary[]; tags: PullFilterTag[]; matches: number; saving: boolean; error: string }>();
const emit = defineEmits<{ change: [tags: PullFilterTag[]] }>();
const terms = useRequestTerms();
const fields = { author: "Author", number: `${terms.short} number`, state: "State", title: "Title", approval: "My approval", risk: "Risk status" } as const;
const field = ref<PullFilterTag["field"]>("author");
const text = ref("");
const stateOptions = ["Draft", "Not draft"] as const;
const state = ref<(typeof stateOptions)[number]>("Draft");
const risk = ref<(typeof riskFilterOptions)[number]>("Risky");
const approvalOptions = ["Approved", "Unapproved"] as const;
const approval = ref<(typeof approvalOptions)[number]>("Unapproved");
const authors = computed(() => [...new Set(props.items.map(pr => pr.author))].sort((a, b) => a.localeCompare(b)));
watch(field, () => { text.value = ""; });
const candidate = computed<PullFilterTag | undefined>(() => {
  if (field.value === "risk") return { field: "risk", value: risk.value };
  if (field.value === "state") return { field: "state", value: state.value };
  if (field.value === "approval") return { field: "approval", value: approval.value };
  if (field.value === "author") return authors.value.includes(text.value) ? { field: "author", value: text.value } : undefined;
  const value = text.value.trim();
  if (!value) return;
  if (field.value === "number") {
    const digits = value.startsWith(terms.prefix) ? value.slice(1) : value;
    const number = Number(digits);
    if (/^\d+$/.test(digits) && number > 0 && Number.isSafeInteger(number)) return { field: "number", value: number };
    return;
  }
  return { field: field.value, value };
});
function isApplied(tag: PullFilterTag) {
  return props.tags.some(t => t.field === tag.field &&
    (tag.field === "title" ? String(t.value).toLowerCase() === tag.value.toLowerCase() : t.value === tag.value));
}
const canAdd = computed(() => candidate.value && !isApplied(candidate.value));
function addTag() {
  if (!canAdd.value || !candidate.value) return;
  emit("change", [...props.tags, candidate.value]);
  text.value = "";
}
</script>

<template>
  <fieldset class="mx-3 min-w-0 text-xs" :disabled="saving" :aria-label="`${terms.title} filters`">
    <form v-show="expanded" id="pull-filter-options" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" :aria-label="`Add a ${terms.noun} filter`" @submit.prevent="addTag">
      <select v-model="field" class="select-control filter-field" aria-label="Filter by">
        <option v-for="(label, key) in fields" :key="key" :value="key">{{ label }}</option>
      </select>
      <select v-if="field === 'author'" v-model="text" class="select-control filter-field flex-1 basis-24" aria-label="Author">
        <option disabled value="">Choose author</option>
        <option v-for="author in authors" :key="author" :value="author" :disabled="isApplied({ field: 'author', value: author })">{{ author }}</option>
      </select>
      <select v-else-if="field === 'risk'" v-model="risk" class="select-control filter-field" aria-label="Risk status">
        <option v-for="option in riskFilterOptions" :key="option" :value="option" :disabled="isApplied({ field: 'risk', value: option })">{{ option }}</option>
      </select>
      <fieldset v-else-if="field === 'state'" class="flex flex-wrap gap-2">
        <legend class="sr-only">{{ terms.short }} state</legend>
        <label v-for="option in stateOptions" :key="option" class="inline-flex items-center gap-1">
          <input v-model="state" type="radio" name="draft-state" :value="option" :disabled="isApplied({ field: 'state', value: option })">{{ option }}
        </label>
      </fieldset>
      <fieldset v-else-if="field === 'approval'" class="flex flex-wrap gap-2">
        <legend class="sr-only">My approval</legend>
        <label v-for="option in approvalOptions" :key="option" class="inline-flex items-center gap-1">
          <input v-model="approval" type="radio" name="my-approval" :value="option" :disabled="isApplied({ field: 'approval', value: option })">{{ option }}
        </label>
      </fieldset>
      <Input v-else v-model="text" type="text" :inputmode="field === 'number' ? 'numeric' : 'text'"
        :aria-label="fields[field]" :placeholder="field === 'number' ? `e.g. ${terms.prefix}42` : 'Title contains…'" class="filter-field flex-1 basis-24" />
      <Button type="submit" size="xs" class="ml-auto" :disabled="!canAdd">Add filter</Button>
    </form>
    <fieldset v-if="tags.length" class="flex min-w-0 flex-wrap items-center gap-1">
      <legend class="sr-only">Active filters</legend>
      <Button v-for="tag in tags" :key="`${tag.field}:${tag.value}`" type="button" size="xs" variant="secondary"
        class="max-w-full rounded-full" :aria-label="`Remove ${fields[tag.field]}: ${tag.value}`"
        :title="`Remove ${fields[tag.field]}: ${tag.value}`" @click="emit('change', tags.filter(t => t !== tag))">
        <span class="truncate">{{ fields[tag.field] }}: {{ tag.value }}</span><X aria-hidden="true" />
      </Button>
      <Button type="button" size="xs" variant="ghost" @click="emit('change', [])">Clear filters</Button>
    </fieldset>
    <p v-if="tags.length" role="status" class="mt-1 mb-2 text-muted-foreground">{{ matches }} of {{ items.length }} open {{ terms.short }}s</p>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </fieldset>
</template>

<style scoped>
.filter-field {
  height: 1.5rem;
  padding: 0.125rem 0.375rem;
  font: inherit;
}
</style>
