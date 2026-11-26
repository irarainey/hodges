<script setup lang="ts">
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { usePreferences } from "../stores/preferences";

const dialog = ref<HTMLDialogElement>();
const preferences = usePreferences();
defineExpose({ open: () => dialog.value?.showModal() });
</script>

<template>
  <dialog ref="dialog" class="preferences-dialog" aria-labelledby="preferences-title">
    <form method="dialog" class="form-card">
      <h2 id="preferences-title">Application preferences</h2>
      <label class="choice">
        <input
          type="checkbox"
          :checked="preferences.autoSummarise"
          aria-describedby="summary-preference-help"
          @change="preferences.setAutoSummarise(($event.currentTarget as HTMLInputElement).checked)"
        >
        Automatically summarise PRs and files
      </label>
      <p id="summary-preference-help" class="muted">
        Opening a PR reviews its metadata, then each available file diff in the background.
        Turn this off to review only the PRs and files you request manually.
      </p>
      <p v-if="preferences.error" class="notice" role="alert">{{ preferences.error }}</p>
      <Button type="submit">Done</Button>
    </form>
  </dialog>
</template>
