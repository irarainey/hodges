<script setup lang="ts">
import { ArrowRight } from "@lucide/vue";
import { type Credentials, requiresProviderKey } from "@workspace/core/contracts";
import { storeToRefs } from "pinia";
import { computed, onMounted, ref, useId, watch } from "vue";
import { RouterLink } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LoadingStatus from "@/components/ui/LoadingStatus.vue";
import GitHubDeviceChallenge from "./GitHubDeviceChallenge.vue";
import { providerNames, useSession } from "./session";

const id = useId();
const session = useSession();
const { error } = storeToRefs(session);
const showForm = computed(() => session.status?.mode === "signed-out" && !session.githubPending && !session.progress);
onMounted(() => { error.value = ""; });
const mode = ref<Credentials["mode"]>();
const provider = ref<Extract<Credentials, { mode: "byok" }>["provider"] | "">("");
const hosted = !window.desktopApi;
const defaultUrls = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  azure: "",
};
const baseUrl = ref("");
const apiKey = ref("");
const model = ref("");
const keyRequired = computed(() => !!provider.value && requiresProviderKey(provider.value, baseUrl.value));

watch(provider, (next) => {
  baseUrl.value = next ? defaultUrls[next] : "";
  model.value = "";
});
watch([mode, provider, baseUrl], () => {
  error.value = "";
  apiKey.value = "";
});

async function submit() {
  if (mode.value === "github") return session.startGitHubSignIn();
  if (mode.value !== "byok" || !provider.value) return;
  if (
    await session.signIn({
      mode: "byok",
      provider: provider.value,
      baseUrl: baseUrl.value,
      ...(apiKey.value && { apiKey: apiKey.value }),
      model: model.value,
    })
  ) {
    apiKey.value = "";
  }
}
</script>

<template>
  <h1>Connect an account</h1>
  <GitHubDeviceChallenge v-if="session.githubPending" />
  <LoadingStatus v-else-if="session.progress" class="notice">{{ session.progress }}</LoadingStatus>
  <form v-else-if="showForm" :id="`${id}-sign-in`" @submit.prevent="submit">
    <p class="page-intro">
      Sign in with GitHub to use your Copilot plan, or connect directly to another model provider.
    </p>
    <fieldset class="form-card">
      <legend class="sr-only">Connection method</legend>
      <div class="choice-group">
        <label class="choice choice-panel"
          ><input v-model="mode" type="radio" name="mode" value="github"> Use GitHub Copilot</label
        >
        <label class="choice choice-panel"
          ><input v-model="mode" type="radio" name="mode" value="byok"> Use another model provider</label
        >
      </div>
      <template v-if="mode === 'byok'">
        <label
          >Provider
          <select class="select-control" v-model="provider" required>
            <option value="" disabled>Choose a provider</option>
            <option v-for="(name, value) in providerNames" :key="value" :value="value">{{ value === "openai" ? "OpenAI or compatible" : name }}</option>
          </select>
        </label>
      </template>
      <template v-if="mode === 'byok' && provider">
        <label :for="`${id}-url`"
          >Base URL
          <Input
            :id="`${id}-url`"
            :aria-describedby="hosted ? `${id}-url-help` : undefined"
            v-model.trim="baseUrl"
            type="url"
            required
            placeholder="https://api.example.com/v1"
          /></label
        >
        <p v-if="hosted" :id="`${id}-url-help`" class="muted">For a custom base URL, ask your Hodges administrator to allow the exact address.</p>
        <label :for="`${id}-model`"
          >Default model or deployment ID <Input :id="`${id}-model`" v-model.trim="model" required /></label
        >
        <label :for="`${id}-key`"
          >{{ keyRequired ? "API key" : "API key (only if your endpoint requires one)" }}
          <Input
            :id="`${id}-key`"
            v-model.trim="apiKey"
            type="password"
            autocomplete="off"
            :required="keyRequired"
          /></label
        >
      </template>
    </fieldset>
  </form>
  <p v-else>Already signed in.</p>
  <p v-if="error" class="notice" role="alert">{{ error }}</p>
  <div class="setup-footer">
    <RouterLink class="mr-auto text-sm text-primary underline" to="/">Back</RouterLink>
    <Button v-if="showForm && mode"
      type="submit" :form="`${id}-sign-in`">{{ mode === "byok" ? "Connect provider" : "Sign in" }} <ArrowRight /></Button>
  </div>
</template>
