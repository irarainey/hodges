<script setup lang="ts">
import { ChevronDown, Plus, X } from "@lucide/vue";
import {
  ComboboxAnchor, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxPortal,
  ComboboxRoot, ComboboxTrigger, ComboboxVirtualizer,
} from "reka-ui";
import { computed, useTemplateRef } from "vue";
import { Button } from "@/components/ui/button";
import BranchCard from "./BranchCard.vue";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace }>();
const emit = defineEmits<{ open: [name: string] }>();
const { names, selected, save, saving, saveError, picker } = props.controller;
const { opened, choice, filter, matches, names: available, loading, error } = picker;
const placeholder = computed(() => {
  if (loading.value) return "Loading branches…";
  if (error.value) return "Branches unavailable";
  return available.value.length ? "Filter branches…" : "No branches to add";
});
const trigger = useTemplateRef<InstanceType<typeof Button>>("trigger");
function togglePicker() {
  if (saving.value) return;
  if (opened.value) {
    picker.close();
    trigger.value?.$el.focus();
  } else {
    void picker.open();
  }
}
async function add() {
  await save(choice.value, "add");
  if (!opened.value && document.activeElement === document.body) trigger.value?.$el.focus();
}
async function remove(name: string) {
  await save(name, "remove");
  if (!names.value.includes(name) && document.activeElement === document.body) trigger.value?.$el.focus();
}
</script>

<template>
  <section class="queue-list-pane workspace-scroll text-sm" aria-labelledby="branches-heading">
    <div class="flex items-center justify-between gap-1 px-3 pt-2 pb-1">
      <h2 id="branches-heading" class="text-sm font-semibold">Branches</h2>
      <Button ref="trigger" type="button" size="icon-xs" variant="ghost" aria-controls="branch-picker"
        :aria-label="opened ? 'Close branch picker' : 'Add a branch…'" :title="opened ? 'Close branch picker' : 'Add a branch…'"
        :aria-expanded="opened" :disabled="saving" @click="togglePicker"><X v-if="opened" /><Plus v-else /></Button>
    </div>
    <form v-if="opened" id="branch-picker" class="mx-3 mb-2 space-y-1" aria-label="Add a branch" @submit.prevent="add" @keydown.esc.stop="togglePicker">
      <div class="flex items-center gap-1.5 text-xs">
        <ComboboxRoot class="min-w-0 flex-1" :model-value="choice" @update:model-value="picker.choose"
          :disabled="saving" open-on-click ignore-filter :reset-search-term-on-select="false" :reset-search-term-on-blur="false">
          <ComboboxAnchor class="relative">
            <ComboboxInput auto-focus class="h-6 w-full rounded-md border border-input bg-background pr-6 pl-1.5"
              aria-label="Branch to add" :aria-busy="loading" :placeholder="placeholder" :spellcheck="false"
              :model-value="choice || filter" @update:model-value="picker.search" />
            <ComboboxTrigger aria-label="Show branches" class="absolute inset-y-0 right-0 px-1">
              <ChevronDown aria-hidden="true" class="size-4" />
            </ComboboxTrigger>
          </ComboboxAnchor>
          <ComboboxPortal>
            <div class="pointer-events-none absolute inset-0 z-50">
              <ComboboxContent position="popper" position-strategy="absolute" align="start" :side-offset="4" :collision-padding="6"
                aria-label="Available branches" class="queue-action-menu pointer-events-auto w-(--reka-combobox-trigger-width) max-h-[min(16rem,var(--reka-combobox-content-available-height,16rem))]">
                <p v-if="!matches.length" role="status" class="px-2 py-1 text-muted-foreground">
                  {{ available.length ? "No matching branches" : placeholder }}
                </p>
                <div v-else class="workspace-scroll">
                  <ComboboxVirtualizer v-slot="{ option }" :options="matches" :estimate-size="28">
                    <ComboboxItem :value="option" :title="option" class="w-full cursor-pointer truncate rounded px-2 leading-7">{{ option }}</ComboboxItem>
                  </ComboboxVirtualizer>
                </div>
              </ComboboxContent>
            </div>
          </ComboboxPortal>
        </ComboboxRoot>
        <Button type="submit" size="xs" :disabled="saving || !available.includes(choice)">Add</Button>
      </div>
      <p v-if="error" role="alert" class="notice">{{ error }}</p>
      <Button v-if="error" type="button" size="xs" variant="outline" @click="picker.retry()">Retry loading branches</Button>
    </form>
    <p v-if="!names.length && !opened" class="px-3 pb-2 text-center text-xs text-muted-foreground">Add a branch to compare it with the default branch.</p>
    <ul v-if="names.length" aria-label="Selected branches" class="pull-list workspace-scroll">
      <BranchCard v-for="name in names" :key="name" :name="name" :selected="selected === name" :saving="saving" :card="controller.card(name)"
        @open="emit('open', name)" @review="controller.reviewCard(name)" @refresh="controller.refresh(name)"
        @cancel="controller.cancelCard(name)" @remove="remove(name)" />
    </ul>
    <p v-if="saveError" role="alert" class="notice mx-3">{{ saveError }}</p>
  </section>
</template>
