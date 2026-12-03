<script setup lang="ts">
import { Check, CircleAlert, Copy } from "@lucide/vue";
import { useTimeoutFn } from "@vueuse/core";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { copyText } from "./clipboard";

const props = defineProps<{ text: string; label: string }>();
const feedback = ref("");
const { start, stop } = useTimeoutFn(() => { feedback.value = ""; }, 2500, { immediate: false });
watch(() => props.text, () => { stop(); feedback.value = ""; });

async function copy() {
  const text = props.text;
  let result: string;
  try {
    await copyText(text);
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
  <Button type="button" size="icon-xs" variant="ghost" class="copy-action" :aria-label="label" :title="feedback || label" @click="copy">
    <Check v-if="feedback === 'Copied'" aria-hidden="true" />
    <CircleAlert v-else-if="feedback" aria-hidden="true" />
    <Copy v-else aria-hidden="true" />
    <span class="sr-only" role="status">{{ feedback }}</span>
  </Button>
</template>
