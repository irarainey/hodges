<script setup lang="ts">
import { pullDiffLink } from "@workspace/core/repositories";
import { computed, nextTick, ref } from "vue";
import { Button } from "@/components/ui/button";
import type { CommentMenuRequest } from "../diff/line-comments";
import { useUiZoom } from "../stores/ui-zoom";

const props = defineProps<{ pull: string; path: string }>();
const provider = computed(() => props.pull.startsWith("https://github.com/") ? "GitHub" : "Azure DevOps");
const menu = ref<HTMLElement>();
const request = ref<CommentMenuRequest>();
const href = ref("");
const notice = ref("");
const zoom = useUiZoom();
let sequence = 0;
async function open(target: CommentMenuRequest) {
  const current = ++sequence;
  const popup = menu.value;
  if (!popup) return;
  request.value = target;
  href.value = "";
  notice.value = "";
  try {
    const url = await pullDiffLink(props.pull, props.path, target.location);
    if (current !== sequence) return;
    href.value = url;
    if (provider.value === "Azure DevOps" && target.location.side === "before")
      notice.value = "Opens the file. Select these Before lines on Azure DevOps.";
  } catch {
    if (current !== sequence) return;
    href.value = props.pull;
    notice.value = "Line link unavailable. Find the file and lines on the PR.";
  }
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
      <Button as-child size="sm" variant="ghost"><a :href="href" target="_blank" rel="noopener noreferrer" @click="menu?.hidePopover()">Add comment on {{ provider }}…</a></Button>
      <p v-if="notice" class="px-2 text-xs">{{ notice }}</p>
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
