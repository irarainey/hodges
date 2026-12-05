<script setup lang="ts">
import { ArrowRight, Check, ExternalLink, FolderGit2 } from "@lucide/vue";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LinkedAccounts from "../account/LinkedAccounts.vue";
import SignInPage from "../account/SignInPage.vue";
import { useSession } from "../account/session";
import { usePreferences } from "../preferences/preferences";
import ReviewModelPicker from "../preferences/ReviewModelPicker.vue";
import { useWorkspace } from "../workspace/workspace";
import { repositoryProviders } from "./provider-presentation";
import RemoveRepositoryButton from "./RemoveRepositoryButton.vue";
import RepositoryLabel from "./RepositoryLabel.vue";
import { useRepositoryAccess } from "./repository-access";

const session = useSession();
const workspace = useWorkspace();
const route = useRoute();
const router = useRouter();
const preferences = usePreferences();
const steps = [
  { key: "connection", label: "Account connection" },
  { key: "model", label: "Models" },
  { key: "repositories", label: "Repositories" },
] as const;
type Step = (typeof steps)[number]["key"];
const initialStep = workspace.repositories.length ? "repositories" : "model";
const step = computed<Step>(() => session.connected
  ? steps.find(({ key }) => key === route.query.step)?.key ?? initialStep
  : "connection");
const stepNumber = computed(() => steps.findIndex(({ key }) => key === step.value) + 1);
const draftModels = ref([...preferences.selectedModels]);
watch([step, () => preferences.reviewModel], () => {
  draftModels.value = [...preferences.selectedModels];
});
function showStep(next: Step) {
  return router.replace({ path: "/setup", query: { ...route.query, step: next } });
}
watch(() => session.connected, (connected) => {
  if (connected) void showStep("model");
});
async function chooseStep(next: Step) {
  if (!session.connected || pending.value || session.busy || next === step.value) return;
  if (next === "repositories") {
    if (step.value !== "model") return;
    pending.value = true;
    try {
      if (preferences.modelsChanged(draftModels.value) && !(await preferences.savePreferences({}, draftModels.value))) return;
    } finally {
      pending.value = false;
    }
  }
  void showStep(next);
}
onMounted(() => {
  if (session.status?.mode !== "signed-out") void session.refresh();
});
const existing = workspace.repositories.find(
  (url) => url === route.query.repository,
);
const { url, address, service, separateToken, token, canReuse, needsToken, usesGitHubSignIn, selectSaved, grant } =
  useRepositoryAccess(existing ?? "", () => session.status?.mode === "github");
const pending = ref(false);
const repositoryError = ref("");
const errorMessage = ref<HTMLElement>();
const notice = ref("");
const savedMessage = ref<HTMLElement>();
watch(url, () => {
  repositoryError.value = "";
  notice.value = "";
}, { flush: "sync" });
const updatingAccess = computed(() => !!address.value.repo &&
  workspace.connectedRepositories.includes(address.value.repo.url));
const savedRepositories = computed(() => {
  const connected = new Set(workspace.connectedRepositories);
  return workspace.repositories.map(url => ({ url, connected: connected.has(url) }));
});
async function useSavedRepository(saved: string, method: "github" | "token") {
  selectSaved(saved, method);
  repositoryError.value = "";
  notice.value = "";
  if (method === "github") await connect();
  else {
    await nextTick();
    document.getElementById("repo-token")?.focus();
  }
}
async function connect() {
  if (pending.value) return;
  repositoryError.value = "";
  notice.value = "";
  const { repo, error } = address.value;
  if (!repo) {
    repositoryError.value = error;
    return;
  }
  pending.value = true;
  try {
    await workspace.connectRepository(grant());
    token.value = "";
    url.value = "";
    notice.value = `Read access confirmed for ${repo.label}.`;
    await nextTick();
    savedMessage.value?.focus();
  } catch (cause) {
    repositoryError.value =
      cause instanceof Error
        ? cause.message
        : "Could not connect the repository.";
    await nextTick();
    errorMessage.value?.focus();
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
        :disabled="item.key === step || !session.connected || pending || session.busy || (item.key === 'repositories' && step === 'connection')"
        @click="chooseStep(item.key)">
        <span aria-hidden="true"><Check v-if="index + 1 < stepNumber" /><template v-else>{{ index + 1 }}</template></span>{{ item.label }}
      </button>
    </li>
  </ol>
  <template v-if="step === 'connection'">
    <SignInPage v-if="session.status?.mode === 'signed-out'" />
    <template v-else>
      <h1>Manage account connection</h1>
      <p class="page-intro">Test your connection here. To switch accounts or model providers, sign out first.</p>
      <div class="form-card">
        <LinkedAccounts />
        <Button v-if="session.connected" type="button" :disabled="session.busy" @click="chooseStep('model')">Continue to models <ArrowRight /></Button>
      </div>
    </template>
  </template>
  <template v-else-if="step === 'model'">
    <h1>Choose review models</h1>
    <p class="page-intro">
      Reviews send file changes and pull or merge request details to your model provider. A file review can include unchanged text from that file. To check a serious finding, Hodges may also send excerpts from related files.
    </p>
    <p v-if="preferences.autoSummarise" class="page-intro">Automatic reviews are on. To browse without sending code, open Preferences (Ctrl + P) and turn off automatic reviews under Review runs before opening a pull or merge request.</p>
    <p v-else class="page-intro">Automatic reviews are off. Opening a pull or merge request won’t start a review.</p>
    <form class="form-card" @submit.prevent="chooseStep('repositories')">
      <ReviewModelPicker id="setup-review-model" v-model="draftModels" active>
        You can change these models later in Preferences → Models.
      </ReviewModelPicker>
      <Button type="submit" :disabled="pending || session.busy">{{ pending ? "Saving model selection…" : "Continue to repositories" }} <ArrowRight /></Button>
    </form>
  </template>
  <template v-else>
    <h1>{{ workspace.repositories.length ? "Manage repositories" : "Connect a repository" }}</h1>
    <p v-if="notice" ref="savedMessage" tabindex="-1" role="status" class="notice success">{{ notice }}</p>
    <template v-if="workspace.repositories.length">
      <h2 class="subheading">Saved repositories</h2>
      <p class="text-sm text-muted-foreground">
        Connect or update as many repositories as you need, then choose Open workspace.
      </p>
      <ul class="saved-list">
        <li v-for="{ url: repo, connected } in savedRepositories" :key="repo">
          <RepositoryLabel :url="repo" />
          <span class="whitespace-nowrap text-xs" :class="connected ? 'positive' : 'text-muted-foreground'">{{ connected ? "Connected" : "Not connected" }}</span>
          <div class="saved-repo-actions">
            <Button v-if="!connected && usesGitHubSignIn(repo)" type="button" size="xs" variant="outline" :disabled="pending || session.busy" @click="useSavedRepository(repo, 'github')">Connect with GitHub</Button>
            <Button type="button" size="xs" variant="outline" :disabled="pending || session.busy" @click="useSavedRepository(repo, 'token')">{{ connected ? "Update token" : "Enter token" }}</Button>
          </div>
          <RemoveRepositoryButton :url="repo" compact :disabled="pending" @removed="notice = `Removed ${$event} from the workspace.`" />
        </li>
      </ul>
      <Button v-if="workspace.connectedRepositories.length" type="button" size="sm" :disabled="pending || session.busy" @click="router.push('/')">Open workspace <ArrowRight /></Button>
    </template>
    <p class="page-intro">
      Enter the HTTPS URL of a GitHub or Azure DevOps repository, or a GitLab.com project
      (for example, https://gitlab.com/group/subgroup/project). Hodges checks read access before saving it.
    </p>
    <form @submit.prevent="connect">
      <fieldset class="form-card" :disabled="pending || session.busy">
        <legend class="sr-only">Repository access</legend>
        <label for="repo-url"
          >Repository URL
          <Input id="repo-url" v-model.trim="url" type="url" required placeholder="https://" />
        </label>
        <template v-if="canReuse">
          <aside v-if="!separateToken" class="guide">
            <strong>Install the Hodges GitHub App to use your GitHub sign-in</strong>
            <p>
              Signing in doesn't give Hodges access to your repository. Install the app
              on the personal account or organisation that owns this repository, then
              select the repository you want to connect. If the app is already installed,
              make sure this repository is included. An organisation owner may need to
              approve your request.
            </p>
            <a
              v-if="session.status?.githubInstallationUrl"
              :href="session.status.githubInstallationUrl"
              target="_blank"
              rel="noopener noreferrer"
              >Install or configure the GitHub App <ExternalLink /></a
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
        <p v-if="service === 'gitlab'" id="gitlab-token-help" class="muted">
          Use a project token to limit access to this project, or a personal token to see your own approval status. Either token needs read_api access.
        </p>
        <label v-if="service && needsToken" for="repo-token"
          >{{ repositoryProviders[service].token }}
          <Input
            id="repo-token"
            v-model.trim="token"
            type="password"
            required
            autocomplete="off"
            :aria-describedby="service === 'gitlab' ? 'gitlab-token-help' : undefined"
          />
        </label>
        <p v-if="repositoryError" ref="errorMessage" tabindex="-1" role="alert" class="notice">
          {{ repositoryError }}
        </p>
        <p v-if="updatingAccess" class="muted">Updating access clears this repository’s saved reviews and chats. Other repositories are not affected.</p>
        <Button
          type="submit"
          :variant="workspace.connectedRepositories.length ? 'outline' : 'default'"
          ><FolderGit2 />{{
            pending ? "Checking access…" : updatingAccess ? "Update access" : "Connect repository"
          }}</Button
        >
      </fieldset>
    </form>
  </template>
</template>
