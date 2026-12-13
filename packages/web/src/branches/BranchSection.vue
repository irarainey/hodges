<script setup lang="ts">
import { Plus, X } from "@lucide/vue";
import { computed, nextTick, useTemplateRef } from "vue";
import { Button } from "@/components/ui/button";
import BranchCard from "./BranchCard.vue";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace }>();
const emit = defineEmits<{ open: [name: string, action?: "review"] }>();
const { names, selected, save, saving, saveError, picker } = props.controller;
const { opened, choice, names: options, loading, error } = picker;
const available = computed(() => options.value.filter(name => !names.value.includes(name)));
const placeholder = computed(() => {
  if (loading.value) return "Loading branches…";
  if (error.value) return "Branches unavailable";
  return available.value.length ? "Choose a branch" : "No branches to add";
});
const select = useTemplateRef<HTMLSelectElement>("select");
const trigger = useTemplateRef<InstanceType<typeof Button>>("trigger");
async function togglePicker() {
  if (saving.value) return;
  if (opened.value) {
    picker.close();
    trigger.value?.$el.focus();
  } else {
    void picker.open();
    await nextTick();
    select.value?.focus();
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
  <section class="shrink-0 border-b border-border text-sm" aria-labelledby="branches-heading">
    <div class="flex items-center justify-between gap-1 px-3 pt-2 pb-1">
      <h2 id="branches-heading" class="text-sm font-semibold">Branches</h2>
      <Button ref="trigger" type="button" size="icon-xs" variant="ghost" aria-controls="branch-picker"
        :aria-label="opened ? 'Close branch picker' : 'Add a branch…'" :title="opened ? 'Close branch picker' : 'Add a branch…'"
        :aria-expanded="opened" :disabled="saving" @click="togglePicker"><X v-if="opened" /><Plus v-else /></Button>
    </div>
    <form v-if="opened" id="branch-picker" class="mx-3 mb-2 space-y-1" aria-label="Add a branch" @submit.prevent="add" @keydown.esc.stop="togglePicker">
      <div class="compact-select-row flex items-center gap-1.5 text-xs">
        <select ref="select" v-model="choice" class="select-control flex-1" aria-label="Branch to add" :aria-busy="loading" :disabled="saving">
          <option value="" disabled>{{ placeholder }}</option>
          <option v-for="name in available" :key="name" :value="name">{{ name }}</option>
        </select>
        <Button type="submit" size="xs" :disabled="saving || !available.includes(choice)">Add</Button>
      </div>
      <p v-if="error" role="alert" class="notice">{{ error }}</p>
      <Button v-if="error" type="button" size="xs" variant="outline" @click="picker.retry()">Retry loading branches</Button>
    </form>
    <p v-if="!names.length && !opened" class="px-3 pb-2 text-center text-xs text-muted-foreground">Add a branch to compare it with the default branch.</p>
    <ul v-if="names.length" aria-label="Selected branches" class="pull-list workspace-scroll max-h-[min(34dvh,18rem)]">
      <BranchCard v-for="name in names" :key="name" :name="name" :selected="selected === name" :saving="saving" :card="controller.card(name)"
        @open="emit('open', name)" @review="emit('open', name, 'review')" @refresh="controller.refresh(name)"
        @cancel-read="controller.cancel()" @remove="remove(name)" />
    </ul>
    <p v-if="saveError" role="alert" class="notice mx-3">{{ saveError }}</p>
  </section>
</template>
