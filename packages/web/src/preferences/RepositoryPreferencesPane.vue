<script setup lang="ts">
import { maxRepositoryReviewGuidanceChars, type RepositoryPreferences } from "@workspace/core/workspace-preferences";
import { computed, ref, shallowRef, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useApiClient } from "../api/injection";
import { listRepositoryBranches } from "../branches/list-branches";
import RepositoryPicker from "../repository/RepositoryPicker.vue";
import { useWorkspace } from "../workspace/workspace";
import { useWorkspaceProfile } from "./workspace-profile";

const props = defineProps<{ edits: Record<string, RepositoryPreferences>; dialog: HTMLDialogElement }>();
const emit = defineEmits<{ edit: [url: string, field: keyof RepositoryPreferences, value: string | undefined] }>();
const repository = defineModel<string>("repository", { required: true });
const workspace = useWorkspace();
const profile = useWorkspaceProfile();
const api = useApiClient();
const url = computed(() => workspace.connectedRepositories.includes(repository.value)
  ? repository.value : workspace.connectedRepositories[0]);
const saved = computed(() => url.value ? profile.settings.repositoryPreferences[url.value] : undefined);
const branches = shallowRef<Awaited<ReturnType<typeof listRepositoryBranches>>>();
const error = ref("");
const loading = ref(false);
const retry = ref(0);
watch([url, retry], async ([repo], _, onCleanup) => {
  branches.value = undefined;
  error.value = "";
  loading.value = !!repo;
  if (!repo) return;
  const request = new AbortController();
  onCleanup(() => request.abort());
  try {
    const result = await listRepositoryBranches(api, repo, request.signal);
    if (!request.signal.aborted) branches.value = result;
  } catch (cause) {
    if (!request.signal.aborted)
      error.value = cause instanceof Error ? cause.message : "Could not load branches.";
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}, { immediate: true });

function field(key: keyof RepositoryPreferences) {
  const original = () => saved.value?.[key] ?? (key === "defaultBranch" ? branches.value?.defaultBranch ?? "" : "");
  return computed({
    get: () => (url.value && props.edits[url.value]?.[key]) ?? original(),
    set(value: string) {
      if (url.value) emit("edit", url.value, key, value === original() ? undefined : value);
    },
  });
}
const defaultBranch = field("defaultBranch");
const guidance = field("reviewGuidance");
</script>

<template>
  <template v-if="url">
    <label for="preferences-repository">Repository</label>
    <RepositoryPicker id="preferences-repository" :model-value="url" :repositories="workspace.connectedRepositories"
      :popup-container="dialog" @update:model-value="repository = $event" />
    <label for="repository-default-branch">Default branch for branch reviews</label>
    <select id="repository-default-branch" v-model="defaultBranch" class="select-control" :disabled="!branches" :aria-busy="loading" aria-describedby="repository-default-help">
      <option v-if="!defaultBranch" disabled value="">{{ loading ? "Loading branches…" : "Branches unavailable" }}</option>
      <option v-if="defaultBranch && !branches?.names.includes(defaultBranch)" :value="defaultBranch">{{ defaultBranch }} (saved)</option>
      <option v-for="name in branches?.names" :key="name" :value="name">{{ name }}</option>
    </select>
    <p id="repository-default-help" class="muted">Hodges compares followed branches against this branch. This does not change the default on your provider or the target of an open PR or MR.</p>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <Button v-if="error" type="button" size="xs" variant="outline" @click="retry++">Retry loading branches</Button>
    <label for="repository-review-guidance">Repository review guidance</label>
    <Textarea :key="url" id="repository-review-guidance" :model-value="guidance" @input="guidance = ($event.target as HTMLTextAreaElement).value"
      :maxlength="maxRepositoryReviewGuidanceChars" rows="3" aria-describedby="repository-guidance-help"
      placeholder="For example: explain migration risks for clients still using the previous API." />
    <p id="repository-guidance-help" class="muted">Adds to General review guidance for this repository only. New reviews and chats can use it to focus their explanations, not to change review rules or enable tools. Do not include secrets. {{ guidance.length }} / {{ maxRepositoryReviewGuidanceChars }} characters.</p>
  </template>
  <p v-else class="muted">Connect a repository in Setup to configure its branch reviews and guidance.</p>
</template>
