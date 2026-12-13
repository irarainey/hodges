<script setup lang="ts">
import type { LineChatSelection } from "@workspace/core/contracts";
import type { DiffLineRange } from "@workspace/core/repositories";
import { computed, nextTick, ref } from "vue";
import { Button } from "@/components/ui/button";
import { useUiZoom } from "../app/ui-zoom";
import { useRequestTerms } from "../repository/provider-presentation";
import type { CommentMenuRequest } from "./line-comments";

const props = defineProps<{ pull?: string; linkFor?: (location: DiffLineRange) => string }>();
const emit = defineEmits<{ explain: [selection: LineChatSelection] }>();
const menu = ref<HTMLElement>();
const request = ref<CommentMenuRequest & { selection?: LineChatSelection }>();
const href = computed(() => request.value && props.linkFor?.(request.value.location));
const zoom = useUiZoom();
const terms = useRequestTerms();
let sequence = 0;
async function open(target: CommentMenuRequest & { selection?: LineChatSelection }) {
  const current = ++sequence;
  const popup = menu.value;
  if (!popup) return;
  request.value = target;
  await nextTick();
  if (!popup.isConnected || current !== sequence) return;
  popup.showPopover();
  const rect = popup.getBoundingClientRect();
  popup.style.left = `${Math.max(0, Math.min(target.x, innerWidth - rect.width)) / zoom.factor}px`;
  popup.style.top = `${Math.max(0, Math.min(target.y, innerHeight - rect.height)) / zoom.factor}px`;
  popup.querySelector<HTMLElement>("button, a")?.focus({ preventScroll: true });
}
function explain() {
  const selection = request.value?.selection;
  menu.value?.hidePopover();
  if (selection) emit("explain", selection);
}
defineExpose({ open });
</script>
<template>
  <div ref="menu" popover="auto" class="comment-menu">
    <template v-if="request">
      <Button v-if="request.selection" type="button" size="sm" variant="ghost" class="justify-start" aria-controls="review-chat-panel" @click="explain">Explain these lines</Button>
      <Button v-if="pull" as-child size="sm" variant="ghost" class="justify-start"><a :href="href ?? pull" target="_blank" rel="noopener noreferrer" @click="menu?.hidePopover()">Comment on {{ terms.short }}</a></Button>
      <p v-if="pull && !href" class="px-2 text-xs">No direct link to these lines. Open the {{ terms.short }} and find the file there.</p>
    </template>
  </div>
</template>
<style scoped>
.comment-menu {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 0.3rem;
  max-width: 20rem;
  border: 1px solid var(--border);
  border-radius: 0.35rem;
  background: var(--panel);
  color: var(--foreground);
}
.comment-menu:popover-open { display: grid; }
</style>
