<script setup lang="ts">
import { ArrowRight, Check, ExternalLink, FolderGit2 } from "@lucide/vue";
import { parseRepository } from "@workspace/core/repositories";
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApiClient } from "../api/injection";
import LinkedAccounts from "../components/LinkedAccounts.vue";
import RemoveRepositoryButton from "../components/RemoveRepositoryButton.vue";
import RepositoryLabel from "../components/RepositoryLabel.vue";
import ReviewModelPicker from "../components/ReviewModelPicker.vue";
import { usePreferences } from "../stores/preferences";
import { useSession } from "../stores/session";
import { useWorkspace } from "../stores/workspace";
import SignInPage from "./SignInPage.vue";

const session = useSession();
const workspace = useWorkspace();
const api = useApiClient();
const route = useRoute();
const router = useRouter();
const preferences = usePreferences();
const steps = [
  { key: "connection", label: "Account connection" },
  { key: "model", label: "Review model" },
  { key: "repositories", label: "Repositories" },
] as const;
type Step = (typeof steps)[number]["key"];
const signedIn = computed(() => !!session.status && session.status.mode !== "signed-out");
const initialStep = workspace.repositories.length ? "repositories" : "model";
const step = computed<Step>(() => signedIn.value
  ? steps.find(({ key }) => key === route.query.step)?.key ?? initialStep
  : "connection");
const stepNumber = computed(() => steps.findIndex(({ key }) => key === step.value) + 1);
const draftModel = ref(preferences.reviewModel ?? "");
watch([step, () => preferences.reviewModel], () => {
  draftModel.value = preferences.reviewModel ?? "";
});
function showStep(next: Step) {
  return router.replace({ path: "/setup", query: { ...route.query, step: next } });
}
watch(signedIn, (connected) => {
  if (connected) void showStep("model");
});
function chooseStep(next: Step) {
  if (!signedIn.value || pending.value || session.busy || next === step.value) return;
  if (next === "repositories" && (step.value !== "model" || !preferences.setReviewModel(draftModel.value))) return;
  void showStep(next);
}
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
    <li v-for="(item, index) in steps" :key="item.key">
      <button type="button" :aria-current="item.key === step ? 'step' : undefined"
        :disabled="item.key === step || !signedIn || pending || session.busy || (item.key === 'repositories' && step === 'connection')"
        @click="chooseStep(item.key)">
        <span aria-hidden="true"><Check v-if="index + 1 < stepNumber" /><template v-else>{{ index + 1 }}</template></span>{{ item.label }}
      </button>
    </li>
  </ol>
  <template v-if="step === 'connection'">
    <SignInPage v-if="!signedIn" />
    <template v-else>
      <h1>Manage account connection</h1>
      <p class="page-intro">Reconnect GitHub for a fresh sign-in, or sign out to switch connection methods.</p>
      <div class="form-card">
        <LinkedAccounts />
        <Button type="button" :disabled="session.busy" @click="chooseStep('model')">Continue to review model <ArrowRight /></Button>
      </div>
    </template>
  </template>
  <template v-else-if="step === 'model'">
    <h1>Choose a review model</h1>
    <p class="page-intro">
      Reviews send file changes and PR details to your model provider.
      <template v-if="preferences.autoSummarise">Automatic reviews are on. To browse without sending code, turn them off in Preferences → General before opening a PR.</template>
      <template v-else>Automatic reviews are off. Opening a PR won't start a review.</template>
    </p>
    <form class="form-card" @submit.prevent="chooseStep('repositories')">
      <ReviewModelPicker id="setup-review-model" v-model="draftModel" active>
        You can change this later in Preferences.
      </ReviewModelPicker>
      <Button type="submit" :disabled="session.busy">Continue to repositories <ArrowRight /></Button>
    </form>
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
              Does the Hodges GitHub App already have access to this repository?
              If so, enter its URL below. Otherwise, grant access on GitHub, then
              return here. An organisation owner may need to approve access.
            </p>
            <a
              v-if="session.status?.githubInstallationUrl"
              :href="session.status.githubInstallationUrl"
              target="_blank"
              rel="noopener noreferrer"
              >Manage repository access on GitHub <ExternalLink /></a
            >
            <p v-else role="alert">
              The GitHub App setup link isn’t available. Use a separate repository
              token, or ask your administrator to enable the link.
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
