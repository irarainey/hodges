<script setup lang="ts">
import { ArrowRight, Check, ExternalLink, FolderGit2 } from "@lucide/vue";
import { parseRepository } from "@workspace/core/repositories";
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApiClient } from "../api/injection";
import RemoveRepositoryButton from "../components/RemoveRepositoryButton.vue";
import RepositoryLabel from "../components/RepositoryLabel.vue";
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
const urlPlaceholder = computed(() =>
  service.value === "github"
    ? "https://github.com/owner/repository"
    : "https://dev.azure.com/organisation/project/_git/repository",
);
const separateToken = ref(false);
const token = ref("");
const pending = ref(false);
const repositoryError = ref("");
const notice = ref("");
const canReuse = computed(
  () => service.value === "github" && session.status?.mode === "github",
);
const needsToken = computed(() => !canReuse.value || separateToken.value);
watch(service, () => {
  url.value = "";
  token.value = "";
  separateToken.value = false;
  repositoryError.value = "";
  notice.value = "";
});
watch(needsToken, () => {
  token.value = "";
});
async function connect() {
  if (pending.value) return;
  repositoryError.value = "";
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
    repositoryError.value =
      cause instanceof Error
        ? cause.message
        : "Could not connect the repository.";
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <p class="eyebrow">Workspace setup</p>
  <ol class="steps" aria-label="Setup progress">
    <li
      :aria-current="session.status?.mode === 'signed-out' ? 'step' : undefined"
    >
      <span
        ><Check v-if="session.status?.mode !== 'signed-out'" /><template v-else
          >1</template
        ></span
      >Model connection
    </li>
    <li
      :aria-current="session.status?.mode !== 'signed-out' ? 'step' : undefined"
    >
      <span>2</span>Repositories
    </li>
  </ol>
  <template v-if="session.status?.mode === 'signed-out'">
    <SignInPage />
  </template>
  <template v-else>
    <h1>Connect repositories</h1>
    <p class="page-intro">
      Choose where to look for pull requests. Hodges checks read access before
      saving a repository.
    </p>
    <form @submit.prevent="connect">
      <fieldset class="form-card" :disabled="pending || session.busy">
        <legend class="sr-only">Repository access</legend>
        <div class="choice-group">
          <label class="choice choice-panel"
            ><input
              v-model="service"
              type="radio"
              name="source"
              value="github"
            >GitHub</label
          >
          <label class="choice choice-panel"
            ><input
              v-model="service"
              type="radio"
              name="source"
              value="azure"
            >Azure DevOps</label
          >
        </div>
        <template v-if="canReuse">
          <aside v-if="!separateToken" class="guide">
            <strong>Using your GitHub sign-in</strong>
            <p>
              Already installed Hodges? Enter the repository URL below.
              Otherwise, select the owner and repositories on GitHub, then
              return here. An organisation owner may need to approve access.
            </p>
            <a
              v-if="session.status?.githubInstallationUrl"
              :href="session.status.githubInstallationUrl"
              target="_blank"
              rel="noopener noreferrer"
              >Install or configure GitHub App <ExternalLink /></a
            >
            <p v-else role="alert">
              The installation link is not configured. The host operator must
              set GITHUB_APP_SLUG to the app’s GitHub slug.
            </p>
          </aside>
          <label class="choice"
            ><input v-model="separateToken" type="checkbox">Use a separate
            repository token</label
          >
        </template>
        <label for="repo-url"
          >Repository URL
          <Input
            id="repo-url"
            v-model.trim="url"
            type="url"
            required
            :placeholder="urlPlaceholder"
          />
        </label>
        <label v-if="needsToken" for="repo-token"
          >{{
            service === "github"
              ? "GitHub fine-grained token (Pull requests: Read-only)"
              : "Azure DevOps personal access token (Code: Read)"
          }}
          <Input
            id="repo-token"
            v-model.trim="token"
            type="password"
            required
            autocomplete="off"
          />
        </label>
        <p v-if="repositoryError" role="alert" class="notice">
          {{ repositoryError }}
        </p>
        <Button
          type="submit"
          :variant="workspace.repositories.length ? 'outline' : 'default'"
          ><FolderGit2 />{{
            pending ? "Checking access…" : "Connect repository"
          }}</Button
        >
      </fieldset>
    </form>
    <p v-if="notice" role="status" class="notice success">{{ notice }}</p>
    <template v-if="workspace.repositories.length">
      <h2 class="subheading">Saved repositories</h2>
      <ul class="saved-list">
        <li v-for="repo in workspace.repositories" :key="repo">
          <RepositoryLabel :url="repo" show-provider />
          <RemoveRepositoryButton :url="repo" :disabled="pending" @removed="notice = `Removed ${$event} from the workspace.`" />
        </li>
      </ul>
      <Button as-child
        ><RouterLink to="/">Open workspace <ArrowRight /></RouterLink></Button
      >
    </template>
  </template>
</template>
