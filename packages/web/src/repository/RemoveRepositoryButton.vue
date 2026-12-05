<script setup lang="ts">
import { Trash2 } from "@lucide/vue";
import { parseRepository } from "@workspace/core/repositories";
import { computed, ref, useId } from "vue";
import { Button } from "@/components/ui/button";
import { useApiClient } from "../api/injection";
import { useWorkspace } from "../workspace/workspace";
import { repositoryProviders } from "./provider-presentation";

const props = defineProps<{ url: string; disabled?: boolean; compact?: boolean }>();
const emit = defineEmits<{ removed: [label: string] }>();
const api = useApiClient();
const workspace = useWorkspace();
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
const repo = computed(() => parseRepository(props.url));
const pending = ref(false);
const error = ref("");

function open() {
  error.value = "";
  dialog.value?.showModal();
}
async function remove() {
  if (pending.value) return;
  const url = props.url;
  pending.value = true;
  error.value = "";
  try {
    await api.removeRepository(url);
    await workspace.forget(url);
    dialog.value?.close();
    emit("removed", repo.value.label);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Could not remove this repository.";
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <Button type="button" :size="compact ? 'icon-xs' : 'icon-sm'" variant="ghost" :disabled="disabled" :aria-label="`Remove ${repo.label} from workspace`" title="Remove repository from workspace" @click="open">
    <Trash2 />
  </Button>
  <dialog ref="dialog" class="compact-dialog" :aria-labelledby="titleId" @cancel="pending && $event.preventDefault()">
    <header class="preferences-header"><h2 :id="titleId">Remove repository?</h2></header>
    <div class="px-6 py-4">
      <p>This clears saved access, reviews and conversations for <strong class="wrap-anywhere">{{ repo.label }}</strong> from this workspace. The repository on {{ repositoryProviders[repo.provider].name }} will not change.</p>
      <p v-if="error" class="notice" role="alert">{{ error }}</p>
    </div>
    <footer class="preferences-footer">
      <Button type="button" size="sm" variant="outline" :disabled="pending" @click="dialog?.close()">Cancel</Button>
      <Button type="button" size="sm" :disabled="pending" @click="remove">{{ pending ? "Removing…" : "Remove repository" }}</Button>
    </footer>
  </dialog>
</template>
