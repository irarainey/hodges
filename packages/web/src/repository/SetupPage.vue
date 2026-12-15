<script setup lang="ts">
import { ArrowRight, Check, ExternalLink, FolderGit2 } from "@lucide/vue";
import { parseRepository } from "@workspace/core/repositories";
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LinkedAccounts from "../account/LinkedAccounts.vue";
import SignInPage from "../account/SignInPage.vue";
import { useSession } from "../account/session";
import { usePreferences } from "../preferences/preferences";
import ReviewModelPicker from "../preferences/ReviewModelPicker.vue";
import { type RepositoryTarget, useWorkspace } from "../workspace/workspace";
import { repositoryProviders } from "./provider-presentation";
import { useRepositoryAccess } from "./repository-access";
import SavedRepositoryList from "./SavedRepositoryList.vue";
import TokenReuseDialog from "./TokenReuseDialog.vue";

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
const { url, address, service, separateToken, token, canReuse, needsToken, savedTokenFrom, usesGitHubSignIn, selectSaved, grant, cancelUpdate, clearDraft } =
  useRepositoryAccess(existing ?? "", () => session.status);
const pending = ref(false);
const repositoryError = ref("");
const errorMessage = ref<HTMLElement>();
const notice = ref("");
const savedMessage = ref<HTMLElement>();
const tokenReuse = ref<InstanceType<typeof TokenReuseDialog>>();
const lifetime = new AbortController();
onScopeDispose(() => lifetime.abort());
watch([url, token], () => tokenReuse.value?.close(), { flush: "sync" });
watch([step, () => session.status], () => {
  token.value = "";
  tokenReuse.value?.close();
}, { flush: "sync" });
watch(url, () => {
  repositoryError.value = "";
  notice.value = "";
}, { flush: "sync" });
const updatingAccess = computed(() => !!address.value.repo &&
  workspace.connectedRepositories.includes(address.value.repo.url));
const accessHelp = computed(() => [
  savedTokenFrom.value ? `Saved token from ${parseRepository(savedTokenFrom.value).label}. Choose Connect repository to check it, or enter a different token.`
    : service.value && needsToken.value ? repositoryProviders[service.value].tokenHelp : "",
  updatingAccess.value ? "Update clears this repository’s saved reviews and chats." : "",
].filter(Boolean).join(" "));
async function closeUpdate() {
  cancelUpdate();
  if (route.query.repository) await router.replace({ query: { ...route.query, repository: undefined } });
  await nextTick();
  document.getElementById("repo-url")?.focus();
}
const savingOrder = ref(false);
const busy = computed(() => pending.value || savingOrder.value || session.busy);
const orderError = ref("");
async function moveRepository(repo: string, target: string) {
  if (busy.value) return;
  savingOrder.value = true;
  notice.value = "";
  orderError.value = "";
  try {
    await workspace.moveRepository(repo, target);
    notice.value = "Repository order saved.";
  } catch (cause) {
    orderError.value = cause instanceof Error ? cause.message : "Could not save the repository order.";
  } finally {
    savingOrder.value = false;
  }
}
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
function submitRepository() {
  if (busy.value) return;
  const repo = address.value.repo;
  if (repo && needsToken.value && !savedTokenFrom.value) {
    const others = workspace.relatedRepositories({ url: repo.url, auth: "token" });
    if (others.length) {
      tokenReuse.value?.open(others);
      return;
    }
  }
  void connect();
}
async function connect(alsoUpdate: RepositoryTarget[] = []) {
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
    const { updated, failed } = await workspace.connectRepository(grant(), alsoUpdate, lifetime.signal);
    clearDraft();
    notice.value = updated.length === 1 ? `Read access confirmed for ${repo.label}.`
      : `Read access confirmed for ${updated.length} repositories, including ${repo.label}.`;
    if (failed.length) repositoryError.value = failed.map(({ url, message }) =>
      `${parseRepository(url).label}: ${message}`).join("\n");
    await nextTick();
    (failed.length ? errorMessage : savedMessage).value?.focus();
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
        :disabled="item.key === step || !session.connected || busy || (item.key === 'repositories' && step === 'connection')"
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
      </div>
      <div v-if="session.connected" class="setup-footer">
        <Button type="button" :disabled="busy" @click="chooseStep('model')">Continue to models <ArrowRight /></Button>
      </div>
    </template>
  </template>
  <template v-else-if="step === 'model'">
    <h1>Choose review models</h1>
    <p class="page-intro">
      Reviews send file changes to your model provider. For a pull or merge request, Hodges can also send its title and description, unchanged file text for context, and excerpts from related files to check a serious finding.
    </p>
    <p v-if="preferences.autoSummarise" class="page-intro">Automatic reviews are on. To browse without sending code, finish setup and turn them off in Preferences → Review runs before opening a branch or request.</p>
    <p v-else class="page-intro">Automatic reviews are off. Opening a branch or request won't start a review.</p>
    <form id="setup-models" class="form-card" @submit.prevent="chooseStep('repositories')">
      <ReviewModelPicker id="setup-review-model" v-model="draftModels" active>
        You can change these models later in Preferences → Models.
      </ReviewModelPicker>
    </form>
    <div class="setup-footer">
      <Button type="submit" form="setup-models" :disabled="busy">{{ pending ? "Saving model selection…" : "Continue to repositories" }} <ArrowRight /></Button>
    </div>
  </template>
  <template v-else>
    <h1>{{ workspace.repositories.length ? "Manage repositories" : "Connect a repository" }}</h1>
    <p v-if="notice" ref="savedMessage" tabindex="-1" role="status" class="notice success">{{ notice }}</p>
    <p v-if="orderError" role="alert" class="notice">{{ orderError }}</p>
    <SavedRepositoryList v-if="workspace.repositories.length" :disabled="busy" :uses-git-hub-sign-in="usesGitHubSignIn"
      @connect="useSavedRepository" @move="moveRepository" @removed="notice = `Removed ${$event} from the workspace.`" />
    <TokenReuseDialog ref="tokenReuse" @choose="connect" />
    <form @submit.prevent="submitRepository">
      <fieldset class="form-card" :disabled="busy">
        <legend class="sr-only">Repository access</legend>
        <div class="grid gap-1">
          <label for="repo-url">Repository URL</label>
          <Input id="repo-url" v-model.trim="url" type="url" required placeholder="https://" :aria-describedby="updatingAccess ? undefined : 'repo-url-help'" />
          <p v-if="!updatingAccess" id="repo-url-help" class="text-[0.6875rem] leading-4 text-muted-foreground">
            Enter the HTTPS URL of a GitHub or Azure DevOps repository, or a GitLab project
            (for example, https://gitlab.com/group/subgroup/project). Hodges checks read access before saving it.
          </p>
        </div>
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
        <div v-if="needsToken || updatingAccess" class="grid gap-1">
          <label v-if="service && needsToken" for="repo-token">{{ repositoryProviders[service].token }}</label>
          <Input
            v-if="needsToken"
            id="repo-token"
            v-model.trim="token"
            type="password"
            :placeholder="savedTokenFrom ? '••••••••' : undefined"
            :required="!savedTokenFrom"
            autocomplete="off"
            aria-describedby="repo-access-help"
          />
          <p id="repo-access-help" class="text-[0.6875rem] leading-4 text-muted-foreground">{{ accessHelp }}</p>
        </div>
        <p v-if="repositoryError" ref="errorMessage" tabindex="-1" role="alert" class="notice whitespace-pre-line">
          {{ repositoryError }}
        </p>
        <div class="flex justify-end gap-2">
          <Button v-if="updatingAccess" type="button" variant="outline" @click="closeUpdate">Cancel</Button>
          <Button type="submit" :variant="workspace.connectedRepositories.length ? 'outline' : 'default'">
            <FolderGit2 />{{ pending ? "Checking access…" : updatingAccess ? "Update" : "Connect repository" }}
          </Button>
        </div>
      </fieldset>
    </form>
    <div v-if="workspace.connectedRepositories.length" class="setup-footer">
      <Button type="button" :disabled="busy" @click="router.push('/')">Open workspace <ArrowRight /></Button>
    </div>
  </template>
</template>
