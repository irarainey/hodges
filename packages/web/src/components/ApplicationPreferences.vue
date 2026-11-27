<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { reviewBudget, reviewConcurrency, reviewLengths } from "@workspace/core/contracts";
import { computed, nextTick, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePreferences } from "../stores/preferences";
import { useSession } from "../stores/session";
import LinkedAccounts from "./LinkedAccounts.vue";
import ReviewModelPicker from "./ReviewModelPicker.vue";

type Theme = "light" | "dark";
const props = defineProps<{
  theme: Theme;
  setTheme: (value: Theme) => boolean;
  themeNotice: string;
}>();
const dialog = ref<HTMLDialogElement>();
const preferences = usePreferences();
const session = useSession();
const showing = ref(false);
const tab = ref("general");
const draftAuto = ref(false);
const draftCommits = ref(preferences.autoReviewCommits);
const draftLimit = ref(preferences.concurrentReviews);
const draftLength = ref(preferences.reviewLength);
function totalWords(scope: "file" | "whole PR") {
  return reviewBudget(scope, draftLength.value).summary.max;
}
const draftTheme = ref<Theme>(props.theme);
const draftModel = ref("");
const signedIn = computed(() => !!session.status && session.status.mode !== "signed-out");
const modelChanged = computed(() => signedIn.value && draftModel.value.trim() !== (preferences.reviewModel ?? ""));
const autoChanged = computed(() => draftAuto.value !== preferences.autoSummarise);
const commitsChanged = computed(() => draftCommits.value !== preferences.autoReviewCommits);
const limitChanged = computed(() => draftLimit.value !== preferences.concurrentReviews);
const lengthChanged = computed(() => draftLength.value !== preferences.reviewLength || !!preferences.lengthError);
const hasChanges = computed(() => modelChanged.value || autoChanged.value || commitsChanged.value || limitChanged.value || lengthChanged.value || draftTheme.value !== props.theme);
watch([() => preferences.githubConnection, () => session.status?.provider, () => session.status?.mode], () => {
  draftModel.value = preferences.reviewModel ?? "";
});
async function open(section: "general" | "model" | "accounts" = "general") {
  draftAuto.value = preferences.autoSummarise;
  draftCommits.value = preferences.autoReviewCommits;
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
  if (commitsChanged.value && !preferences.setAutoReviewCommits(draftCommits.value)) {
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
defineExpose({ open, close: () => dialog.value?.close(), isOpen: () => !!dialog.value?.open });
</script>

<template>
  <dialog ref="dialog" class="preferences-dialog" aria-labelledby="preferences-title" @close="showing = !!dialog?.open">
    <div class="preferences-form">
      <header class="preferences-header"><h2 id="preferences-title">Preferences</h2></header>
      <Tabs v-model="tab" orientation="vertical" class="preferences-body">
        <TabsList class="preferences-tabs" aria-label="Preferences sections">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="model">Model</TabsTrigger>
          <TabsTrigger value="accounts">Account connection</TabsTrigger>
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
            Automatically review PRs and files
          </label>
          <p id="summary-preference-help" class="muted">Review the PR and its changed files when you open it. Turn this off to start reviews manually.</p>
          <p v-if="preferences.error" class="notice" role="alert">{{ preferences.error }}</p>
          <label class="choice">
            <input v-model="draftCommits" type="checkbox" aria-describedby="commit-preference-help">
            Review commits after a PR review
          </label>
          <p id="commit-preference-help" class="muted">Review the changed files first, then the PR as a whole, then its commits. This also applies when you start a PR review manually.</p>
          <p v-if="preferences.commitError" class="notice" role="alert">{{ preferences.commitError }}</p>
          <label for="review-length">Review length</label>
          <select id="review-length" v-model="draftLength" class="select-control" aria-describedby="review-length-help">
            <option v-for="length in reviewLengths" :key="length" :value="length">{{ length[0].toUpperCase() + length.slice(1) }}</option>
          </select>
          <p id="review-length-help" class="muted">Up to {{ totalWords("file") }} words for a file review or {{ totalWords("whole PR") }} for a commit or small PR. Larger PRs allow up to twice the small-PR limit, depending on reviewed files and changed lines. Scorecards and line notes are separate.</p>
          <p v-if="preferences.lengthError" class="notice" role="alert">{{ preferences.lengthError }}</p>
          <label for="review-limit">Concurrent reviews</label>
          <select id="review-limit" v-model="draftLimit" class="select-control" aria-describedby="review-limit-help">
            <option v-for="n in reviewConcurrency" :key="n" :value="n">{{ n }}</option>
          </select>
          <p id="review-limit-help" class="muted">Shared by PR, file and commit reviews. Choose a lower limit if memory is tight or your provider throttles requests. Reviews already running will finish.</p>
          <p v-if="preferences.limitError" class="notice" role="alert">{{ preferences.limitError }}</p>
        </TabsContent>
        <TabsContent as="form" value="model" class="preferences-panel" @submit.prevent="save">
          <h3 class="eyebrow">Review model</h3>
          <ReviewModelPicker v-if="signedIn" id="review-model" v-model="draftModel" :active="showing && tab === 'model'">
            If automatic reviews are on, Hodges reuses a matching review or starts one with the selected model.
          </ReviewModelPicker>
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
