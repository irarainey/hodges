<script setup lang="ts">
import { ChevronDown, GitBranch, X } from "@lucide/vue";
import { nextTick, ref, useTemplateRef } from "vue";
import { Button } from "@/components/ui/button";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace }>();
const emit = defineEmits<{ open: [name: string] }>();
const { names, selected, save, saving, saveError, picker } = props.controller;
const { opened, query, matches, more, loading, error } = picker;
const expanded = ref(true);
const search = useTemplateRef<HTMLInputElement>("search");
const trigger = useTemplateRef<InstanceType<typeof Button>>("trigger");
function toggleList() {
  expanded.value = !expanded.value;
  if (!expanded.value) picker.close();
}
async function togglePicker() {
  if (opened.value) {
    picker.close();
    trigger.value?.$el.focus();
  } else {
    expanded.value = true;
    void picker.open();
    await nextTick();
    search.value?.focus();
  }
}
</script>

<template>
  <section class="shrink-0 border-b border-border p-2 text-sm" aria-label="Branch selection">
    <div class="flex items-center justify-between gap-1">
      <Button type="button" size="xs" variant="ghost" aria-controls="selected-branches"
        :aria-expanded="expanded" @click="toggleList">
        <ChevronDown aria-hidden="true" :class="{ '-rotate-90': !expanded }" />
        Selected branches ({{ names.length }})
      </Button>
      <Button ref="trigger" type="button" size="xs" variant="outline" aria-controls="branch-picker"
        :aria-expanded="opened" @click="togglePicker">{{ opened ? "Close picker" : "Choose branches…" }}</Button>
    </div>
    <div v-if="expanded" id="selected-branches">
      <section v-if="opened" id="branch-picker" aria-label="Branch picker" class="my-2 space-y-1 rounded border border-border p-2"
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
      <p v-if="!names.length && !opened" class="mt-1 px-2 text-xs text-muted-foreground">Choose a branch to compare with the default branch.</p>
      <ul v-if="names.length" class="workspace-scroll mt-1 max-h-40">
        <li v-for="name in names" :key="name" class="flex items-center gap-1">
          <Button type="button" size="sm" :variant="selected === name ? 'secondary' : 'ghost'"
            class="min-w-0 flex-1 justify-start" :aria-pressed="selected === name" :title="name" @click="emit('open', name)">
            <GitBranch aria-hidden="true" /><span class="truncate font-mono">{{ name }}</span>
          </Button>
          <Button type="button" size="icon-xs" variant="ghost" :disabled="saving"
            :aria-label="`Remove ${name} from selected branches`" title="Remove from this list, not from GitHub"
            @click="save(name, 'remove')"><X aria-hidden="true" /></Button>
        </li>
      </ul>
    </div>
    <p v-if="saveError" role="alert" class="notice">{{ saveError }}</p>
  </section>
</template>
