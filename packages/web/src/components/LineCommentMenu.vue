<script setup lang="ts">
import type { DiffLineRange } from "@workspace/core/repositories";
import { computed, nextTick, ref } from "vue";
import { Button } from "@/components/ui/button";
import type { CommentMenuRequest } from "../diff/line-comments";
import { useUiZoom } from "../stores/ui-zoom";

const props = defineProps<{ pull: string; linkFor?: (location: DiffLineRange) => string; highlightFor: (location: DiffLineRange) => string | undefined }>();
const provider = computed(() => props.pull.startsWith("https://github.com/") ? "GitHub" : "Azure DevOps");
const menu = ref<HTMLElement>();
const request = ref<CommentMenuRequest>();
const href = computed(() => request.value && props.linkFor?.(request.value.location));
const highlightHref = computed(() => request.value && props.highlightFor(request.value.location));
const zoom = useUiZoom();
let sequence = 0;
async function open(target: CommentMenuRequest) {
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
  popup.querySelector("a")?.focus({ preventScroll: true });
}
defineExpose({ open });
</script>
<template>
  <div ref="menu" popover="auto" class="comment-menu">
    <template v-if="request">
      <p class="px-2 text-xs text-muted-foreground">{{ request.location.side === "before" ? "Before" : "After" }} {{ request.location.start }}<template v-if="request.location.end !== request.location.start">–{{ request.location.end }}</template></p>
      <Button as-child size="sm" variant="ghost"><a :href="href ?? pull" target="_blank" rel="noopener noreferrer" @click="menu?.hidePopover()">{{ provider === "Azure DevOps" ? "Comment in Azure DevOps PR" : "Add comment on GitHub…" }}</a></Button>
      <Button v-if="highlightHref" as-child size="sm" variant="ghost"><a :href="highlightHref" target="_blank" rel="noopener noreferrer" @click="menu?.hidePopover()">View highlighted lines only</a></Button>
      <p v-if="!href" class="px-2 text-xs">Line link unavailable. Find the file and lines on the PR.</p>
      <p v-else-if="provider === 'Azure DevOps'" class="px-2 text-xs">In the PR's Files tab, select the lines and click the comment bubble beside the line numbers. The file viewer is read-only.</p>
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
</style>
