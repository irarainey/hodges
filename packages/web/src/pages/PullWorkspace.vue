<script setup lang="ts">
import {
  type PullPage,
  type PullSummary,
  parseRepository,
  pullRequestUrl,
} from "@workspace/core/repositories";
import { ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { useApiClient } from "../api/injection";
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
const loading = ref(false);
const error = ref("");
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
    <section aria-label="Pull request details">
      <template v-if="selected">
        <p>{{ parseRepository(repository).label }} · #{{ selected.number }}</p>
        <h2>{{ selected.title }}</h2>
        <p>Opened by {{ selected.author }}</p>
        <p><code>{{ selected.source }}</code> → <code>{{ selected.target }}</code></p>
        <a :href="pullRequestUrl(repository, selected.number)" target="_blank" rel="noopener noreferrer">View on {{ parseRepository(repository).provider === "github" ? "GitHub" : "Azure DevOps" }}</a>
      </template>
      <p v-else>Select a pull request to see its details.</p>
    </section>
  </div>
</template>
