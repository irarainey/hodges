<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { type ReviewModel, reviewBudget, reviewConcurrency, reviewLengths } from "@workspace/core/contracts";
import { computed, nextTick, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApiClient } from "../api/injection";
import { usePreferences } from "../stores/preferences";
import { useSession } from "../stores/session";
import LinkedAccounts from "./LinkedAccounts.vue";

type Theme = "light" | "dark";
const props = defineProps<{
  theme: Theme;
  setTheme: (value: Theme) => boolean;
  themeNotice: string;
}>();
const dialog = ref<HTMLDialogElement>();
const preferences = usePreferences();
const session = useSession();
const api = useApiClient();
const showing = ref(false);
const tab = ref("general");
const draftAuto = ref(false);
const draftLimit = ref(preferences.concurrentReviews);
const draftLength = ref(preferences.reviewLength);
function totalWords(scope: "file" | "whole PR") {
  const { summary, rationale } = reviewBudget(scope, draftLength.value);
  return `${summary.min + rationale.min}–${summary.max + rationale.max}`;
}
const draftTheme = ref<Theme>(props.theme);
const draftModel = ref("");
const signedIn = computed(() => !!session.status && session.status.mode !== "signed-out");
const modelChanged = computed(() => signedIn.value && draftModel.value.trim() !== (preferences.reviewModel ?? ""));
const autoChanged = computed(() => draftAuto.value !== preferences.autoSummarise);
const limitChanged = computed(() => draftLimit.value !== preferences.concurrentReviews);
const lengthChanged = computed(() => draftLength.value !== preferences.reviewLength || !!preferences.lengthError);
const hasChanges = computed(() => modelChanged.value || autoChanged.value || limitChanged.value || lengthChanged.value || draftTheme.value !== props.theme);
const models = ref<ReviewModel[]>([]);
const loading = ref(false);
const loadError = ref("");
const retry = ref(0);
const connection = computed(() => {
  const status = session.status;
  return status?.mode === "github" ? `github:${status.login ?? ""}` : status?.provider ?? status?.mode;
});
let catalog: Promise<ReviewModel[]> | undefined;
watch(connection, () => {
  catalog = undefined;
  models.value = [];
  draftModel.value = preferences.reviewModel ?? "";
});
watch([showing, tab, connection, retry], async ([open, section], _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  loadError.value = "";
  loading.value = false;
  if (!open || section !== "model" || session.status?.mode !== "github") return;
  loading.value = true;
  try {
    catalog ??= api.listReviewModels();
    const options = await catalog;
    if (current) models.value = options;
  } catch (cause) {
    if (current) loadError.value = cause instanceof Error ? cause.message : "Could not load review models.";
  } finally {
    if (current) loading.value = false;
  }
});
function retryModels() {
  catalog = undefined;
  retry.value++;
}
async function open(section: "general" | "model" | "accounts" = "general") {
  draftAuto.value = preferences.autoSummarise;
  draftLimit.value = preferences.concurrentReviews;
  draftLength.value = preferences.reviewLength;
  draftTheme.value = props.theme;
  draftModel.value = preferences.reviewModel ?? "";
  tab.value = section;
  showing.value = true;
  await nextTick();
  dialog.value?.showModal();
  const target = section === "model" && signedIn.value ? "#review-model" : '[role="tab"][aria-selected="true"]';
  dialog.value?.querySelector<HTMLElement>(target)?.focus();
}
async function save() {
  if (modelChanged.value && !preferences.setReviewModel(draftModel.value)) {
    tab.value = "model";
    await nextTick();
    dialog.value?.querySelector<HTMLElement>("#review-model")?.focus();
    return;
  }
  if (autoChanged.value && !preferences.setAutoSummarise(draftAuto.value)) {
    tab.value = "general";
    return;
  }
  if (limitChanged.value && !(await preferences.setConcurrentReviews(draftLimit.value))) {
    tab.value = "general";
    return;
  }
  if (lengthChanged.value && !preferences.setReviewLength(draftLength.value)) {
    tab.value = "general";
    return;
  }
  if (draftTheme.value !== props.theme && !props.setTheme(draftTheme.value)) {
    tab.value = "general";
    return;
  }
  dialog.value?.close();
}
// A normal app quit retains the selected model; Cancel and Escape close the dialog first.
useEventListener(window, "pagehide", () => {
  if (dialog.value?.open && modelChanged.value) preferences.setReviewModel(draftModel.value);
});
defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="preferences-dialog" aria-labelledby="preferences-title" @close="showing = !!dialog?.open">
    <div class="preferences-form">
      <header class="preferences-header"><h2 id="preferences-title">Preferences</h2></header>
      <Tabs v-model="tab" orientation="vertical" class="preferences-body">
        <TabsList class="preferences-tabs" aria-label="Preferences sections">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="model">Model</TabsTrigger>
          <TabsTrigger value="accounts">Linked Accounts</TabsTrigger>
        </TabsList>
        <TabsContent value="general" class="preferences-panel">
          <fieldset>
            <legend class="eyebrow">Theme</legend>
            <div class="choice-group">
              <label class="choice"><input type="radio" v-model="draftTheme" name="theme" value="light">Light</label>
              <label class="choice"><input type="radio" v-model="draftTheme" name="theme" value="dark">Dark</label>
            </div>
          </fieldset>
          <p v-if="themeNotice" role="alert" class="notice">{{ themeNotice }}</p>
          <h3 class="eyebrow">Automatic reviews</h3>
          <label class="choice">
            <input v-model="draftAuto" type="checkbox" aria-describedby="summary-preference-help">
            Automatically summarise PRs and files
          </label>
          <p id="summary-preference-help" class="muted">Review the PR and its changed files when you open it. Turn this off to request each summary manually.</p>
          <p v-if="preferences.error" class="notice" role="alert">{{ preferences.error }}</p>
          <label for="review-length">Review length</label>
          <select id="review-length" v-model="draftLength" class="select-control" aria-describedby="review-length-help">
            <option v-for="length in reviewLengths" :key="length" :value="length">{{ length[0].toUpperCase() + length.slice(1) }}</option>
          </select>
          <p id="review-length-help" class="muted">File reviews use {{ totalWords("file") }} words. Overall PR reviews use {{ totalWords("whole PR") }} words, with more room to explain how the changes fit together.</p>
          <p v-if="preferences.lengthError" class="notice" role="alert">{{ preferences.lengthError }}</p>
          <label for="review-limit">Concurrent reviews</label>
          <select id="review-limit" v-model="draftLimit" class="select-control" aria-describedby="review-limit-help">
            <option v-for="n in reviewConcurrency" :key="n" :value="n">{{ n }}</option>
          </select>
          <p id="review-limit-help" class="muted">Shared by PR and file reviews. Choose a lower limit if memory is tight or your provider throttles requests. Reviews already running will finish.</p>
          <p v-if="preferences.limitError" class="notice" role="alert">{{ preferences.limitError }}</p>
        </TabsContent>
        <TabsContent as="form" value="model" class="preferences-panel" @submit.prevent="save">
          <h3 class="eyebrow">Review model</h3>
          <template v-if="session.status && signedIn">
            <label for="review-model">{{ session.status.mode === "github" ? "Copilot model" : "Model or deployment ID" }}</label>
            <select v-if="session.status.mode === 'github'" id="review-model" v-model="draftModel" class="select-control" aria-describedby="review-model-help">
              <option value="">Copilot default</option>
              <option v-if="draftModel && !models.some(model => model.id === draftModel)" :value="draftModel">{{ draftModel }} ({{ loading || loadError ? "saved" : "not in the current model list" }})</option>
              <option v-for="model in models" :key="model.id" :value="model.id">{{ model.name }}</option>
            </select>
            <Input v-else id="review-model" v-model="draftModel" maxlength="200" autocomplete="off" :placeholder="session.status.model" aria-describedby="review-model-help" />
            <p id="review-model-help" class="muted">
              <template v-if="session.status.mode === 'byok'">Leave blank to use {{ session.status.model }} from Setup. </template>
              Reviews are cached separately for each model. With automatic summaries on, saving a new model reviews the open PR with it.
            </p>
            <p v-if="loading" role="status" class="muted">Loading available models…</p>
            <p v-else-if="loadError" role="alert" class="notice">{{ loadError }} <Button type="button" size="sm" variant="ghost" @click="retryModels">Retry</Button></p>
            <p v-else-if="session.status.mode === 'github' && !models.length" class="muted">No additional models are available for this account.</p>
            <p v-if="preferences.modelError" role="alert" class="notice">{{ preferences.modelError }}</p>
          </template>
          <p v-else class="muted">Sign in to choose a review model.</p>
        </TabsContent>
        <TabsContent value="accounts" class="preferences-panel">
          <LinkedAccounts v-if="showing" />
        </TabsContent>
      </Tabs>
      <footer class="preferences-footer">
        <Button type="button" size="sm" variant="outline" @click="dialog?.close()">Cancel</Button>
        <Button type="button" size="sm" :disabled="!hasChanges" @click="save">Save</Button>
      </footer>
    </div>
  </dialog>
</template>
