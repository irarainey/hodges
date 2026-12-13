<script setup lang="ts">
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "../workspace/workspace";

defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ cleared: [] }>();
const workspace = useWorkspace();
const dialog = ref<HTMLDialogElement>();
const error = ref("");

function confirm() {
  error.value = "";
  dialog.value?.showModal();
}
async function clear() {
  if (workspace.clearingReviewData) return;
  error.value = "";
  try {
    await workspace.clearReviewData();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not clear local review data. Try again.";
    return;
  }
  dialog.value?.close();
  emit("cleared");
}
</script>

<template>
  <h3 class="eyebrow">Local review data</h3>
  <p class="muted">Remove saved branch, PR and MR review data across your repositories. Your sign-in, repository connections, preferences and diagnostic logs stay as they are.</p>
  <Button type="button" size="sm" variant="outline" class="self-start" :disabled="disabled || workspace.clearingReviewData" @click="confirm">Clear local review data…</Button>
  <dialog ref="dialog" class="compact-dialog" aria-labelledby="clear-review-title" aria-describedby="clear-review-help" @cancel="workspace.clearingReviewData && $event.preventDefault()">
    <header class="preferences-header"><h2 id="clear-review-title">Clear all local review data?</h2></header>
    <div class="space-y-2 px-6 py-4">
      <p id="clear-review-help">This stops active reviews and permanently deletes saved reviews, conversations, PR and MR details, and cached files. It cannot be undone.</p>
      <p>Nothing changes on the Git provider. The next time you open a branch or request, Hodges loads it again. Your automatic review settings still apply.</p>
      <p v-if="error" class="notice" role="alert">{{ error }}</p>
    </div>
    <footer class="preferences-footer">
      <Button type="button" size="sm" variant="outline" :disabled="workspace.clearingReviewData" @click="dialog?.close()">Cancel</Button>
      <Button type="button" size="sm" variant="destructive" :disabled="disabled || workspace.clearingReviewData" @click="clear">{{ workspace.clearingReviewData ? "Clearing…" : "Clear local review data" }}</Button>
    </footer>
  </dialog>
</template>
