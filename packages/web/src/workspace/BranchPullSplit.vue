<script setup lang="ts">
import { computed } from "vue";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { webActivity } from "../api/activity";
import { useRequestTerms } from "../repository/provider-presentation";
import { branchHeight, useDividerPosition } from "./divider-position";
import { useSidebarLists } from "./sidebar-lists";

const terms = useRequestTerms();
const lists = useSidebarLists();
const split = computed(() => lists.visible.branches && lists.visible.requests);
const { read, save, notice } = useDividerPosition("branchHeightPercent");
const initial = read();
let dragging = false;
let pending: number | undefined;
function persist(size: number) {
  if (save(size)) webActivity("saveDivider")("completed");
}
function resize(size: number, previous?: number) {
  if (previous === undefined) return;
  if (dragging) pending = size;
  else persist(size);
}
function drag(active: boolean) {
  dragging = active;
  if (!active && pending !== undefined) {
    persist(pending);
    pending = undefined;
  }
}
</script>

<template>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <p v-if="!lists.visible.branches && !lists.visible.requests" class="m-auto px-4 py-2 text-center text-sm text-muted-foreground" role="status">
    Choose a panel in View → Panels.
  </p>
  <ResizablePanelGroup v-show="lists.visible.branches || lists.visible.requests" direction="vertical" class="min-h-0 flex-1" :keyboard-resize-by="5">
    <ResizablePanel v-show="lists.visible.branches" id="followed-branches" :default-size="initial" :min-size="branchHeight.min"
      :max-size="branchHeight.max" @resize="resize">
      <slot name="branches" />
    </ResizablePanel>
    <ResizableHandle v-show="split" :disabled="!split" with-handle class="workspace-grip" aria-orientation="horizontal"
      :aria-label="`Resize branches and ${terms.noun}s`" :title="`Resize branches and ${terms.noun}s`" @dragging="drag" />
    <ResizablePanel v-show="lists.visible.requests" id="open-pulls" :default-size="100 - initial" :min-size="100 - branchHeight.max">
      <section class="queue-list-pane workspace-scroll" aria-labelledby="open-pulls-heading"><slot /></section>
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
