<script setup lang="ts">
import type { PullReport as Assessment } from "@workspace/core/contracts";
import type { PullDetails } from "@workspace/core/pull-details";
import { reviewEvidence } from "@workspace/core/pull-report";
import {
  type PullPage,
  type PullSummary,
  parseRepository,
  pullRequestUrl,
} from "@workspace/core/repositories";
import { computed, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { useApiClient } from "../api/injection";
import ChangedFiles from "../components/ChangedFiles.vue";
import PullReport from "../components/PullReport.vue";
import { useSession } from "../stores/session";
import { useWorkspace } from "../stores/workspace";

const api = useApiClient();
const workspace = useWorkspace();
const session = useSession();
const repository = ref(workspace.repositories[0]);
const page = ref(1);
const refresh = ref(0);
const result = ref<PullPage>();
const selected = ref<PullSummary>();
const detailPane = ref<HTMLElement>();
const loading = ref(false);
const error = ref("");
const details = ref<PullDetails>();
const reports = new Map<string, Assessment>();
const reportKey = computed(() => details.value && selected.value
  ? JSON.stringify([repository.value, selected.value.number, reviewEvidence(details.value)])
  : "");
const detailError = ref("");
const retryDetails = ref(0);
watch(
  repository,
  () => {
    page.value = 1;
  },
  { flush: "sync" },
);
watch(
  [repository, page, refresh, () => session.status?.mode],
  async ([url, index], _, onCleanup) => {
    let current = true;
    onCleanup(() => {
      current = false;
    });
    result.value = undefined;
    reports.clear();
    selected.value = undefined;
    error.value = "";
    loading.value = session.status?.mode !== "signed-out";
    if (!loading.value) return;
    try {
      const data = await api.listPullRequests(url, index);
      if (current) result.value = data;
    } catch (cause) {
      if (current)
        error.value =
          cause instanceof Error
            ? cause.message
            : "Could not load pull requests.";
    } finally {
      if (current) loading.value = false;
    }
  },
  { immediate: true },
);
watch([repository, selected, retryDetails], async ([url, pr], _, onCleanup) => {
  detailPane.value?.scrollTo(0, 0);
  let current = true;
  onCleanup(() => {
    current = false;
  });
  details.value = undefined;
  detailError.value = "";
  if (!pr) return;
  try {
    const data = await api.getPullDetails(url, pr.number);
    if (current) details.value = data;
  } catch (cause) {
    if (current)
      detailError.value = cause instanceof Error
        ? cause.message
        : "Could not load pull request details.";
  }
});
</script>

<template>
  <div class="workspace">
    <aside aria-label="Pull request queue">
      <h1>Pull Requests</h1>
      <label>Repository
        <select v-model="repository">
          <option v-for="url in workspace.repositories" :key="url" :value="url">{{ parseRepository(url).label }}</option>
        </select>
      </label>
      <p><RouterLink to="/setup">Add Repository</RouterLink></p>
      <p v-if="session.status?.mode === 'signed-out'">Sign in again to read your saved repositories. <RouterLink :to="{path:'/setup',query:{repository}}">Reconnect</RouterLink></p>
      <template v-else>
        <button type="button" class="secondary" :disabled="loading" @click="refresh++">Refresh</button>
        <p v-if="loading" role="status">Loading open pull requests…</p>
        <div v-else-if="error"><p role="alert">{{ error }}</p><RouterLink :to="{path:'/setup',query:{repository}}">Reconnect Repository</RouterLink></div>
        <template v-else-if="result">
          <p v-if="!result.items.length">No open pull requests on this page.</p>
          <ul v-else class="pull-list">
            <li v-for="pr in result.items" :key="pr.number">
              <button type="button" class="secondary" :aria-pressed="selected?.number === pr.number" @click="selected=pr">
                <span>#{{ pr.number }}</span> {{ pr.title }}
              </button>
            </li>
          </ul>
          <div v-if="result.more || page > 1" class="actions">
            <button type="button" class="secondary" :disabled="page===1" @click="page--">Previous</button>
            <span>Page {{ page }}</span>
            <button type="button" class="secondary" :disabled="!result.more" @click="page++">Next</button>
          </div>
        </template>
      </template>
    </aside>
    <section ref="detailPane" aria-label="Pull request details">
      <template v-if="selected">
        <p>{{ parseRepository(repository).label }} · #{{ selected.number }}</p>
        <h2>{{ selected.title }}</h2>
        <PullReport v-if="details" :key="reportKey" :repository="repository" :number="selected.number"
          :previous="reports.get(reportKey)" @generated="reports.set(reportKey, $event)" />
        <p>Opened by {{ selected.author }}</p>
        <p><code>{{ selected.source }}</code> → <code>{{ selected.target }}</code></p>
        <a :href="pullRequestUrl(repository, selected.number)" target="_blank" rel="noopener noreferrer">View on {{ parseRepository(repository).provider === "github" ? "GitHub" : "Azure DevOps" }}</a>
        <div v-if="detailError">
          <p role="alert">{{ detailError }}</p>
          <button type="button" class="secondary" @click="retryDetails++">Retry Details</button>
        </div>
        <p v-else-if="!details" role="status">Loading pull request details…</p>
        <template v-else>
          <h3>Description</h3>
          <p v-if="details.description.trim()" class="pr-description">{{ details.description }}</p>
          <p v-else>No description provided.</p>
          <h3>Commits ({{ details.commits.items.length }}{{ details.commits.truncated ? "+" : "" }})</h3>
          <ul v-if="details.commits.items.length" class="pr-items">
            <li v-for="commit in details.commits.items" :key="commit.id"><code :title="commit.id">{{ commit.id.slice(0, 8) }}</code> {{ commit.message }}</li>
          </ul>
          <p v-else-if="!details.commits.truncated">No commits.</p>
          <p v-if="details.commits.truncated">Only part of the commit list is shown. Open the pull request on the provider for the full list.</p>
          <h3>Files changed ({{ details.files.items.length }}{{ details.files.truncated ? "+" : "" }})</h3>
          <ChangedFiles v-if="details.files.items.length" :key="JSON.stringify([repository, selected.number])"
            :repository="repository" :number="selected.number" :files="details.files.items" />
          <p v-else-if="!details.files.truncated">No changed files.</p>
          <p v-if="details.files.truncated">Only part of the file list is shown. Open the pull request on the provider for the full list.</p>
        </template>
      </template>
      <p v-else>Select a pull request to see its details.</p>
    </section>
  </div>
</template>
