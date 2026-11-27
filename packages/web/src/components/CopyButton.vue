<script setup lang="ts">
import { Check, CircleAlert, Copy } from "@lucide/vue";
import { useTimeoutFn } from "@vueuse/core";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";

const props = defineProps<{ text: string; label: string }>();
const feedback = ref("");
const { start, stop } = useTimeoutFn(() => { feedback.value = ""; }, 2500, { immediate: false });
watch(() => props.text, () => { stop(); feedback.value = ""; });

// Desktop denies the async clipboard permission. A user-initiated Copy
// command can supply plain text without changing the selection or focus.
function copyCommand(text: string) {
  let supplied = false;
  function supply(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    supplied = true;
  }
  document.addEventListener("copy", supply, true);
  try {
    if (!document.execCommand("copy") || !supplied) throw new Error("Copy unavailable");
  } finally {
    document.removeEventListener("copy", supply, true);
  }
}

async function copy() {
  const text = props.text;
  let result: string;
  try {
    if (window.desktopApi || !navigator.clipboard) copyCommand(text);
    else await navigator.clipboard.writeText(text);
    result = "Copied";
  } catch {
    result = "Could not copy. Select the text and copy it manually.";
  }
  if (props.text === text) {
    feedback.value = result;
    start();
  }
}
</script>

<template>
  <Button type="button" size="icon-xs" variant="ghost" :aria-label="label" :title="feedback || label" @click="copy">
    <Check v-if="feedback === 'Copied'" aria-hidden="true" />
    <CircleAlert v-else-if="feedback" aria-hidden="true" />
    <Copy v-else aria-hidden="true" />
    <span class="sr-only" role="status">{{ feedback }}</span>
  </Button>
</template>
