<script setup lang="ts">
import { parseRepository } from "@workspace/core/repositories";
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { useApiClient } from "../api/injection";
import { useSession } from "../stores/session";
import { useWorkspace } from "../stores/workspace";
import SignInPage from "./SignInPage.vue";

const session = useSession();
const workspace = useWorkspace();
const api = useApiClient();
const route = useRoute();
onMounted(() => {
  void session.refresh();
});
const existing = workspace.repositories.find(
  (url) => url === route.query.repository,
);
const service = ref<"github" | "azure">(
  existing ? parseRepository(existing).provider : "github",
);
const url = ref(existing ?? "");
const separateToken = ref(false);
const token = ref("");
const pending = ref(false);
const error = ref("");
const notice = ref("");
const canReuse = computed(
  () => service.value === "github" && session.status?.mode === "github",
);
const needsToken = computed(() => !canReuse.value || separateToken.value);
watch(service, () => {
  url.value = "";
  token.value = "";
  separateToken.value = false;
  error.value = "";
  notice.value = "";
});
watch(needsToken, () => {
  token.value = "";
});
async function connect() {
  if (pending.value) return;
  error.value = "";
  notice.value = "";
  pending.value = true;
  try {
    const repo = parseRepository(url.value);
    if (repo.provider !== service.value)
      throw new Error("Choose the service that matches this repository URL.");
    const saved = await api.connectRepository(
      needsToken.value
        ? { url: repo.url, auth: "token", token: token.value }
        : { url: repo.url, auth: "github" },
    );
    workspace.remember(saved);
    token.value = "";
    url.value = "";
    notice.value = `Connected ${repo.label}. Add another repository or open your workspace.`;
  } catch (cause) {
    error.value =
      cause instanceof Error
        ? cause.message
        : "Could not connect the repository.";
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <template v-if="session.status?.mode === 'signed-out'">
    <p>Setup · Step 1 of 2</p>
    <SignInPage />
  </template>
  <template v-else>
    <p>Setup · Step 2 of 2</p>
    <h1>Connect Repositories</h1>
    <p>Add at least one repository. Hodges checks read access before saving it.</p>
    <form @submit.prevent="connect">
      <fieldset :disabled="pending || session.busy">
        <legend>Repository access</legend>
        <div class="actions">
          <label class="choice choice-panel"><input v-model="service" type="radio" name="source" value="github">GitHub</label>
          <label class="choice choice-panel"><input v-model="service" type="radio" name="source" value="azure">Azure DevOps</label>
        </div>
        <template v-if="canReuse">
          <template v-if="!separateToken">
            <p>To give Hodges repository access, choose the repository owner on GitHub and select the repositories to share. An organisation owner may need to approve your request.</p>
            <p v-if="session.status?.githubInstallationUrl"><a :href="session.status.githubInstallationUrl" target="_blank" rel="noopener noreferrer">Install or Configure GitHub App</a></p>
            <p v-else role="alert">The installation link is not configured for this sign-in app. The host operator must set GITHUB_APP_SLUG to the slug from the app's GitHub page.</p>
            <p>Already installed? Enter the repository URL below. After installing, return here and choose <strong>Connect Repository</strong>. No new sign-in is needed.</p>
          </template>
          <label class="choice"><input v-model="separateToken" type="checkbox">Use a separate repository token</label>
        </template>
        <label>Repository URL
          <input v-model.trim="url" type="url" required :placeholder="service === 'github' ? 'https://github.com/owner/repository' : 'https://dev.azure.com/organisation/project/_git/repository'">
        </label>
        <label v-if="needsToken">{{ service === "github" ? "GitHub fine-grained token (Pull requests: Read-only)" : "Azure DevOps personal access token (Code: Read)" }}
          <input v-model.trim="token" type="password" required autocomplete="off">
        </label>
        <button type="submit">{{ pending ? "Checking access…" : "Connect Repository" }}</button>
      </fieldset>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="workspace.repositories.length">
      <h2>Saved Repositories</h2>
      <ul><li v-for="repo in workspace.repositories" :key="repo">{{ parseRepository(repo).label }}</li></ul>
      <RouterLink class="button" to="/">Open Workspace</RouterLink>
    </template>
    <p><RouterLink to="/connection">Model Connection Settings</RouterLink></p>
  </template>
</template>
