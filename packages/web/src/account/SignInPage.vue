<script setup lang="ts">
import { ArrowRight } from "@lucide/vue";
import type { Credentials } from "@workspace/core/contracts";
import { computed, ref, useId, watch } from "vue";
import { RouterLink } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LoadingStatus from "@/components/ui/LoadingStatus.vue";
import GitHubDeviceChallenge from "./GitHubDeviceChallenge.vue";
import { providerNames, useSession } from "./session";

defineProps<{ embedded?: boolean }>();
const id = useId();
const session = useSession();
const mode = ref<Credentials["mode"]>("github");
const provider =
  ref<Extract<Credentials, { mode: "byok" }>["provider"]>("openai");
const showAzureUrlHelp = computed(() => provider.value === "azure" && !window.desktopApi);
const defaultUrls = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  azure: "",
};
const baseUrl = ref(defaultUrls.openai);
const apiKey = ref("");
const model = ref("");

watch(provider, (next) => {
  baseUrl.value = defaultUrls[next];
});

async function submit() {
  if (mode.value === "github") return session.startGitHubSignIn();
  if (
    await session.signIn({
      mode: "byok",
      provider: provider.value,
      baseUrl: baseUrl.value,
      apiKey: apiKey.value,
      model: model.value,
    })
  ) {
    apiKey.value = "";
  }
}
</script>

<template>
  <h1 v-if="!embedded">Connect an account</h1>
  <GitHubDeviceChallenge v-if="session.githubPending" />
  <LoadingStatus v-else-if="session.progress" class="notice">{{ session.progress }}</LoadingStatus>
  <form v-else-if="session.status?.mode === 'signed-out'" @submit.prevent="submit">
    <p class="page-intro">
      Sign in with GitHub to use your Copilot plan, or use an API key from your model provider.
    </p>
    <fieldset class="form-card">
      <legend class="sr-only">Connection method</legend>
      <div class="choice-group">
        <label class="choice choice-panel"
          ><input v-model="mode" type="radio" name="mode" value="github"> Sign
          in with GitHub</label
        >
        <label class="choice choice-panel"
          ><input v-model="mode" type="radio" name="mode" value="byok"> Use an API key</label
        >
      </div>
      <template v-if="mode === 'byok'">
        <label
          >Provider
          <select class="select-control" v-model="provider">
            <option v-for="(name, value) in providerNames" :key="value" :value="value">{{ name }}</option>
          </select>
        </label>
        <label :for="`${id}-url`"
          >Base URL
          <Input
            :id="`${id}-url`"
            :aria-describedby="showAzureUrlHelp ? `${id}-url-help` : undefined"
            v-model.trim="baseUrl"
            type="url"
            required
            placeholder="https://api.example.com/v1"
          /></label
        >
        <p v-if="showAzureUrlHelp" :id="`${id}-url-help`" class="muted">Your Hodges administrator must allow this Azure base URL before you can connect.</p>
        <label :for="`${id}-model`"
          >Default model or deployment ID <Input :id="`${id}-model`" v-model.trim="model" required /></label
        >
        <label :for="`${id}-key`"
          >API key
          <Input
            :id="`${id}-key`"
            v-model.trim="apiKey"
            type="password"
            autocomplete="off"
            required
          /></label
        >
      </template>
      <Button type="submit">{{ mode === "byok" ? "Connect provider" : "Sign in" }} <ArrowRight /></Button>
    </fieldset>
  </form>
  <p v-else>Already signed in.</p>
  <p v-if="!embedded" class="page-footer"><RouterLink to="/">Back</RouterLink></p>
</template>
