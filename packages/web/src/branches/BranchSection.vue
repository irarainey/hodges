<script setup lang="ts">
import { Plus, X } from "@lucide/vue";
import { nextTick, useTemplateRef } from "vue";
import { Button } from "@/components/ui/button";
import BranchCard from "./BranchCard.vue";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace }>();
const emit = defineEmits<{ open: [name: string, action?: "review"] }>();
const { names, selected, save, saving, saveError, picker } = props.controller;
const { opened, query, matches, more, loading, error } = picker;
const search = useTemplateRef<HTMLInputElement>("search");
const trigger = useTemplateRef<InstanceType<typeof Button>>("trigger");
async function togglePicker() {
  if (opened.value) {
    picker.close();
    trigger.value?.$el.focus();
  } else {
    void picker.open();
    await nextTick();
    search.value?.focus();
  }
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
        :aria-label="opened ? 'Close branch picker' : 'Add branches…'" :title="opened ? 'Close branch picker' : 'Add branches…'"
        :aria-expanded="opened" @click="togglePicker"><X v-if="opened" /><Plus v-else /></Button>
    </div>
    <section v-if="opened" id="branch-picker" aria-label="Branch picker" class="mx-2 mb-2 space-y-1 rounded border border-border p-2"
      @keydown.esc.stop="togglePicker">
      <label class="block text-xs font-medium" for="branch-search">Search loaded branches</label>
      <input id="branch-search" ref="search" v-model="query" type="search" class="w-full rounded border border-input bg-background px-2 py-1" />
      <ul v-if="matches.length" class="workspace-scroll max-h-36">
        <li v-for="name in matches" :key="name" class="flex items-center justify-between gap-1 py-0.5">
          <code class="min-w-0 wrap-anywhere">{{ name }}</code>
          <Button type="button" size="xs" variant="quiet" :disabled="saving || names.includes(name)"
            :aria-label="`Add ${name} to selected branches`" @click="save(name, 'add')">
            {{ names.includes(name) ? "Added" : "Add" }}
          </Button>
        </li>
      </ul>
      <p v-else-if="!loading && !error" role="status" class="text-xs text-muted-foreground">No matching branches{{ more ? " on the loaded pages" : "" }}.</p>
      <p v-if="loading" role="status" class="text-xs">Loading branches…</p>
      <p v-if="error" role="alert" class="notice">{{ error }}</p>
      <Button v-if="!loading && (more || error)" type="button" size="xs" variant="outline"
        @click="picker.loadMore()">{{ error ? "Retry loading branches" : "Load more branches" }}</Button>
    </section>
    <p v-if="!names.length && !opened" class="px-3 pb-2 text-xs text-muted-foreground">Add a branch to compare it with the default branch.</p>
    <ul v-if="names.length" aria-label="Selected branches" class="pull-list workspace-scroll max-h-[min(34dvh,18rem)]">
      <BranchCard v-for="name in names" :key="name" :name="name" :selected="selected === name" :saving="saving" :card="controller.card(name)"
        @open="emit('open', name)" @review="emit('open', name, 'review')" @remove="remove(name)" />
    </ul>
    <p v-if="saveError" role="alert" class="notice mx-3">{{ saveError }}</p>
  </section>
</template>
