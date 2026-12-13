<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { reviewBudget, reviewConcurrency, reviewLengths } from "@workspace/core/contracts";
import { maxReviewGuidanceChars, pullRefreshIntervals, type RepositoryPreferences } from "@workspace/core/workspace-preferences";
import { computed, nextTick, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import LinkedAccounts from "../account/LinkedAccounts.vue";
import { useSession } from "../account/session";
import { diagnosticDeliveryFailed } from "../api/hosted-diagnostics";
import { useWorkspace } from "../workspace/workspace";
import ClearReviewData from "./ClearReviewData.vue";
import { useDiagnosticSettings } from "./diagnostic-settings";
import { usePreferences } from "./preferences";
import RepositoryPreferencesPane from "./RepositoryPreferencesPane.vue";
import ReviewModelPicker from "./ReviewModelPicker.vue";

type Theme = "light" | "dark";
const props = defineProps<{
  theme: Theme;
  setTheme: (value: Theme) => boolean;
  themeNotice: string;
}>();
const dialog = ref<HTMLDialogElement>();
const preferences = usePreferences();
const workspace = useWorkspace();
const short = computed(() => workspace.terms.short);
const session = useSession();
const diagnostics = useDiagnosticSettings();
const desktop = !!window.desktopApi;
const { enabled: writeLogs, directory: logDirectory, error: logError, saved: logSettings } = diagnostics;
const showing = ref(false);
const tab = ref("workspace");
const draftRefresh = ref(preferences.autoRefreshPulls);
const draftMinutes = ref(preferences.pullRefreshMinutes);
const draftTimestamp = ref(preferences.pullTimestamp);
const draftTimeFormat = ref(preferences.pullOpenedFormat);
const draftLoadImages = ref(preferences.autoLoadDescriptionImages);
const draftComments = ref(preferences.showInlineComments);
const draftAuto = ref(false);
const draftNewHead = ref(preferences.autoReviewNewHead);
const draftDescription = ref(preferences.autoReviewDescription);
const draftLimit = ref(preferences.concurrentReviews);
const draftLength = ref(preferences.reviewLength);
const draftGuidance = ref(preferences.reviewGuidance);
const draftRepository = ref("");
const repoEdits = ref<Record<string, RepositoryPreferences>>({});
const repositoryChanges = computed(() => Object.entries(repoEdits.value).map(([url, change]) => ({ url, ...change })));
function editRepository(url: string, field: keyof RepositoryPreferences, value: string | undefined) {
  const patch = { ...repoEdits.value[url] };
  if (value === undefined) delete patch[field];
  else patch[field] = value;
  if (Object.keys(patch).length) repoEdits.value[url] = patch;
  else delete repoEdits.value[url];
}
function totalWords(scope: "file" | "whole PR" | "commit") {
  return reviewBudget(scope, draftLength.value).summary.max;
}
const draftTheme = ref<Theme>(props.theme);
const draftModels = ref<string[]>([""]);
const signedIn = computed(() => !!session.status && session.status.mode !== "signed-out");
const modelChanged = computed(() => signedIn.value && preferences.modelsChanged(draftModels.value));
const refreshChanged = computed(() => draftRefresh.value !== preferences.autoRefreshPulls);
const minutesChanged = computed(() => draftMinutes.value !== preferences.pullRefreshMinutes);
const timestampChanged = computed(() => draftTimestamp.value !== preferences.pullTimestamp);
const timeFormatChanged = computed(() => draftTimeFormat.value !== preferences.pullOpenedFormat);
const loadImagesChanged = computed(() => draftLoadImages.value !== preferences.autoLoadDescriptionImages);
const commentsChanged = computed(() => draftComments.value !== preferences.showInlineComments);
const autoChanged = computed(() => draftAuto.value !== preferences.autoSummarise);
const newHeadChanged = computed(() => draftNewHead.value !== preferences.autoReviewNewHead);
const descriptionChanged = computed(() => draftDescription.value !== preferences.autoReviewDescription);
const limitChanged = computed(() => draftLimit.value !== preferences.concurrentReviews);
const lengthChanged = computed(() => draftLength.value !== preferences.reviewLength);
const guidanceChanged = computed(() => draftGuidance.value.trim() !== preferences.reviewGuidance);
const hasChanges = computed(() => repositoryChanges.value.length > 0 || diagnostics.changed.value || refreshChanged.value || minutesChanged.value || timestampChanged.value || timeFormatChanged.value || loadImagesChanged.value || commentsChanged.value || modelChanged.value || autoChanged.value || newHeadChanged.value || descriptionChanged.value || limitChanged.value || lengthChanged.value || guidanceChanged.value || draftTheme.value !== props.theme);
watch([() => preferences.githubConnection, () => session.status?.provider, () => session.status?.mode], () => {
  draftModels.value = [...preferences.selectedModels];
});
async function open(section: "workspace" | "model" | "accounts" = "workspace") {
  void diagnostics.reset();
  session.error = "";
  preferences.error = "";
  draftRefresh.value = preferences.autoRefreshPulls;
  draftMinutes.value = preferences.pullRefreshMinutes;
  draftTimestamp.value = preferences.pullTimestamp;
  draftTimeFormat.value = preferences.pullOpenedFormat;
  draftLoadImages.value = preferences.autoLoadDescriptionImages;
  draftComments.value = preferences.showInlineComments;
  draftAuto.value = preferences.autoSummarise;
  draftNewHead.value = preferences.autoReviewNewHead;
  draftDescription.value = preferences.autoReviewDescription;
  draftLimit.value = preferences.concurrentReviews;
  draftLength.value = preferences.reviewLength;
  draftGuidance.value = preferences.reviewGuidance;
  draftRepository.value = workspace.selectedRepository ?? "";
  repoEdits.value = {};
  draftTheme.value = props.theme;
  draftModels.value = [...preferences.selectedModels];
  tab.value = section;
  showing.value = true;
  await nextTick();
  dialog.value?.showModal();
  const target = section === "model" && signedIn.value ? "#review-model" : '[role="tab"][aria-selected="true"]';
  dialog.value?.querySelector<HTMLElement>(target)?.focus();
}
const saving = ref(false);
async function save() {
  if (saving.value) return;
  const changes = {
    ...(refreshChanged.value && { autoRefreshPulls: draftRefresh.value }),
    ...(minutesChanged.value && { pullRefreshMinutes: draftMinutes.value }),
    ...(timestampChanged.value && { pullTimestamp: draftTimestamp.value }),
    ...(timeFormatChanged.value && { pullOpenedFormat: draftTimeFormat.value }),
    ...(loadImagesChanged.value && { autoLoadDescriptionImages: draftLoadImages.value }),
    ...(commentsChanged.value && { showInlineComments: draftComments.value }),
    ...(autoChanged.value && { autoSummarise: draftAuto.value }),
    ...(newHeadChanged.value && { autoReviewNewHead: draftNewHead.value }),
    ...(descriptionChanged.value && { autoReviewDescription: draftDescription.value }),
    ...(limitChanged.value && { concurrentReviews: draftLimit.value }),
    ...(lengthChanged.value && { reviewLength: draftLength.value }),
    ...(guidanceChanged.value && { reviewGuidance: draftGuidance.value.trim() }),
    ...(repositoryChanges.value.length && { repositoryPreference: repositoryChanges.value }),
  };
  if (Object.keys(changes).length || modelChanged.value) {
    saving.value = true;
    const saved = await preferences.savePreferences(changes, modelChanged.value ? draftModels.value : undefined);
    saving.value = false;
    if (!saved) {
      if (preferences.modelError) tab.value = "model";
      else if (repositoryChanges.value.length) tab.value = "repos";
      return;
    }
    repoEdits.value = {};
  }
  if (draftTheme.value !== props.theme && !props.setTheme(draftTheme.value)) {
    tab.value = "workspace";
    return;
  }
  if (diagnostics.changed.value) {
    saving.value = true;
    const saved = await diagnostics.save();
    saving.value = false;
    if (!saved) {
      tab.value = "diagnostics";
      return;
    }
  }
  dialog.value?.close();
}
// A normal app quit retains the selected model; Cancel and Escape close the dialog first.
useEventListener(window, "pagehide", () => {
  if (dialog.value?.open && modelChanged.value && !saving.value) void preferences.savePreferences({}, draftModels.value);
});
defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="preferences-dialog" aria-labelledby="preferences-title" @cancel="saving && $event.preventDefault()" @close="showing = !!dialog?.open">
    <div class="preferences-form">
      <header class="preferences-header"><h2 id="preferences-title">Preferences</h2></header>
      <Tabs v-model="tab" orientation="vertical" class="preferences-body">
        <TabsList class="preferences-tabs" aria-label="Preferences sections">
          <TabsTrigger value="workspace">Workspace</TabsTrigger>
          <TabsTrigger value="repos">Repos</TabsTrigger>
          <TabsTrigger value="review-runs">Review runs</TabsTrigger>
          <TabsTrigger value="review-style">Review style</TabsTrigger>
          <TabsTrigger value="model">Models</TabsTrigger>
          <TabsTrigger value="accounts">Account</TabsTrigger>
          <TabsTrigger value="diagnostics">Diagnostics</TabsTrigger>
        </TabsList>
        <TabsContent value="workspace" class="preferences-panel">
          <h3 class="eyebrow">Display</h3>
          <fieldset>
            <legend>Theme</legend>
            <div class="choice-group">
              <label class="choice"><input type="radio" v-model="draftTheme" name="theme" value="light">Light</label>
              <label class="choice"><input type="radio" v-model="draftTheme" name="theme" value="dark">Dark</label>
            </div>
          </fieldset>
          <p v-if="themeNotice" role="alert" class="notice">{{ themeNotice }}</p>
          <fieldset class="pb-1">
            <legend>Show {{ short }} timestamp</legend>
            <div class="choice-group">
              <label class="choice"><input v-model="draftTimestamp" type="radio" name="pr-timestamp" value="opened">Opened</label>
              <label class="choice"><input v-model="draftTimestamp" type="radio" name="pr-timestamp" value="updated" aria-describedby="updated-time-help">Last updated</label>
            </div>
            <p id="updated-time-help" class="muted">If the provider doesn't supply an update time, Hodges shows the latest commit time instead.</p>
          </fieldset>
          <fieldset class="pb-1">
            <legend>Timestamp format</legend>
            <div class="choice-group">
              <label class="choice"><input v-model="draftTimeFormat" type="radio" name="pr-time-format" value="relative">Minutes, hours or days ago</label>
              <label class="choice"><input v-model="draftTimeFormat" type="radio" name="pr-time-format" value="date-time">Date and time</label>
            </div>
          </fieldset>
          <label class="choice">
            <input v-model="draftLoadImages" type="checkbox">
            Automatically load images in {{ short }} descriptions and comments
          </label>
          <label class="choice">
            <input v-model="draftComments" type="checkbox" aria-describedby="inline-comments-help">
            Show user comments
          </label>
          <p id="inline-comments-help" class="muted">Show the {{ short }} discussion, file comment counts and comments in diffs. Hodges doesn't send them to the model.</p>
          <h3 class="eyebrow">List refresh</h3>
          <label class="choice">
            <input v-model="draftRefresh" type="checkbox" aria-describedby="pull-refresh-help">
            Automatically refresh the list
          </label>
          <p id="pull-refresh-help" class="muted">The same interval applies to every repository. Hodges checks only the selected repository, even in the background. If the request you're reading has closed, its pane closes. If it has new commits, your automatic review settings apply.</p>
          <label for="pull-refresh-minutes">Refresh interval</label>
          <select id="pull-refresh-minutes" v-model="draftMinutes" class="select-control" :disabled="!draftRefresh">
            <option v-for="minutes in pullRefreshIntervals" :key="minutes" :value="minutes">{{ minutes }} {{ minutes === 1 ? "minute" : "minutes" }}</option>
          </select>
        </TabsContent>
        <TabsContent value="repos" class="preferences-panel">
          <RepositoryPreferencesPane v-if="showing && dialog" v-model:repository="draftRepository" :edits="repoEdits" :dialog="dialog" @edit="editRepository" />
        </TabsContent>
        <TabsContent value="review-runs" class="preferences-panel">
          <h3 class="eyebrow">Automatic reviews</h3>
          <label class="choice">
            <input v-model="draftAuto" type="checkbox" aria-describedby="summary-preference-help">
            Automatically review {{ short }}s and files
          </label>
          <p id="summary-preference-help" class="muted">Opening a {{ workspace.terms.noun }} or a selected branch starts a review when needed. Your model provider receives the changes and, for a {{ short }}, its details. File reviews can include unchanged text from the file and, to check a serious finding, excerpts from related files. Turn this off to browse without starting reviews.</p>
          <label class="choice">
            <input v-model="draftNewHead" type="checkbox" :disabled="!draftAuto" aria-describedby="new-head-preference-help">
            Review again when the latest commit changes
          </label>
          <p id="new-head-preference-help" class="muted">Review changed files and update the overview when you open a {{ workspace.terms.noun }} after a push, or when a refresh finds a new commit on the {{ short }} you're reading or a branch you've added to the list. Turn this off to keep refreshing without starting a review.</p>
          <label class="choice">
            <input v-model="draftDescription" type="checkbox" :disabled="!draftAuto" aria-describedby="description-preference-help">
            Recheck edited titles and descriptions
          </label>
          <p id="description-preference-help" class="muted">When you open or refresh a reviewed {{ short }}, check its edited title or description without reviewing the files again. Turn this off to recheck the wording manually.</p>
          <h3 class="eyebrow">Run limit</h3>
          <label for="review-limit">Concurrent reviews</label>
          <select id="review-limit" v-model="draftLimit" class="select-control" aria-describedby="review-limit-help">
            <option v-for="n in reviewConcurrency" :key="n" :value="n">{{ n }}</option>
          </select>
          <p id="review-limit-help" class="muted">This limits how many model calls can run at once across manual and automatic reviews. Lower it if memory is low or your provider limits requests. Calls already running will finish.</p>
        </TabsContent>
        <TabsContent value="review-style" class="preferences-panel">
          <label for="review-length">Review length</label>
          <select id="review-length" v-model="draftLength" class="select-control" aria-describedby="review-length-help">
            <option v-for="length in reviewLengths" :key="length" :value="length">{{ length[0].toUpperCase() + length.slice(1) }}</option>
          </select>
          <p id="review-length-help" class="muted">Up to {{ totalWords("whole PR") }} words for a small {{ short }} overview, {{ totalWords("commit") }} for a small commit, and {{ totalWords("file") }} for a file. Larger {{ short }}s and commits get more room. Scorecards and review notes don't count towards these limits.</p>
          <label for="review-guidance">General review guidance</label>
          <Textarea id="review-guidance" v-model="draftGuidance" :maxlength="maxReviewGuidanceChars" rows="3" aria-describedby="review-guidance-help"
            placeholder="For example: explain how changes affect someone upgrading from the previous release." />
          <p id="review-guidance-help" class="muted">Your model receives this optional guidance only with new reviews and chat requests. Saving changes won't start a review or change existing reviews and ratings. Guidance cannot change the review rules or enable tools. Do not include secrets.</p>
        </TabsContent>
        <TabsContent as="form" value="model" class="preferences-panel" @submit.prevent="save">
          <ReviewModelPicker v-if="signedIn" id="review-model" v-model="draftModels" :active="showing && tab === 'model'">
            With automatic reviews on, Hodges reuses a matching review or starts one with these models.
          </ReviewModelPicker>
          <p v-else class="muted">Sign in to choose a review model.</p>
        </TabsContent>
        <TabsContent value="accounts" class="preferences-panel">
          <LinkedAccounts v-if="showing" />
        </TabsContent>
        <TabsContent value="diagnostics" class="preferences-panel">
          <h3 class="eyebrow">Logging</h3>
          <label class="choice"><input v-model="writeLogs" type="checkbox" :disabled="!logSettings || saving" aria-describedby="logging-help">Write diagnostic logs</label>
          <p id="logging-help" class="muted">Save to start or stop recording. Logs include actions, timing and outcomes, not repository content or credentials.</p>
          <template v-if="desktop">
            <p class="muted">Each session writes to a new subfolder. Logging stops at 32 MiB or 128 sessions per destination. Move old sessions or choose another folder to continue.</p>
            <label for="diagnostic-folder">Log folder</label>
            <div class="flex items-center gap-2">
              <input id="diagnostic-folder" class="select-control min-w-0" :value="logDirectory" placeholder="Choose a local folder" readonly :disabled="!writeLogs">
              <Button type="button" size="sm" variant="outline" :disabled="!writeLogs || saving" @click="diagnostics.browse">Browse…</Button>
            </div>
          </template>
          <p v-else class="muted">Your workspace writes diagnostics to the server console. The host operator can stream them with Docker logs. No log files are created by Hodges.</p>
          <p v-if="logError" class="notice" role="alert">{{ logError }}</p>
          <p v-if="!desktop && diagnosticDeliveryFailed" class="notice" role="alert">Some browser diagnostics did not reach the server. Check the connection and reload to retry.</p>
          <ClearReviewData v-if="showing" :disabled="saving || (!desktop && !signedIn)" @cleared="dialog?.close()" />
        </TabsContent>
      </Tabs>
      <footer class="preferences-footer">
        <p v-if="preferences.error && !preferences.modelError" class="notice mr-auto" role="alert">{{ preferences.error }}</p>
        <Button type="button" size="sm" variant="outline" :disabled="saving" @click="dialog?.close()">Cancel</Button>
        <Button type="button" size="sm" :disabled="!hasChanges || saving" @click="save">{{ saving ? "Saving…" : "Save" }}</Button>
      </footer>
    </div>
  </dialog>
</template>
