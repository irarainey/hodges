<script setup lang="ts">
import { ArrowRight, Copy, ExternalLink } from "@lucide/vue";
import { type Credentials, githubDeviceUrl } from "@workspace/core/contracts";
import { onBeforeUnmount, ref, useId, watch } from "vue";
import { RouterLink } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApiClient } from "../api/injection";
import { useSession } from "../stores/session";

defineProps<{ embedded?: boolean }>();
const id = useId();
const api = useApiClient();
const session = useSession();
const mode = ref<Credentials["mode"]>("github");
const githubBusy = ref(false);
const userCode = ref("");
const copyNotice = ref("");
async function copyCode() {
  try {
    await navigator.clipboard.writeText(userCode.value);
    copyNotice.value = "Code copied.";
  } catch {
    copyNotice.value = "Select and copy the code manually.";
  }
}
let attempt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const provider =
  ref<Extract<Credentials, { mode: "byok" }>["provider"]>("openai");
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

function stopGitHubSignIn() {
  attempt++;
  clearTimeout(timer);
  githubBusy.value = false;
  userCode.value = "";
  copyNotice.value = "";
}
onBeforeUnmount(stopGitHubSignIn);

async function cancelGitHubSignIn() {
  stopGitHubSignIn();
  await session.signOut();
}

async function githubSignIn() {
  if (githubBusy.value) return;
  const current = ++attempt;
  githubBusy.value = true;
  session.error = "";
  function fail(error: unknown) {
    if (current !== attempt) return;
    stopGitHubSignIn();
    session.error =
      error instanceof Error ? error.message : "GitHub sign-in failed.";
  }
  try {
    const challenge = await api.startGitHubSignIn();
    if (current !== attempt) return;
    userCode.value = challenge.userCode;
    const delay = challenge.intervalSeconds * 1000;
    async function check() {
      try {
        const approved = await api.checkGitHubSignIn();
        if (current !== attempt) return;
        if (!approved) {
          timer = setTimeout(check, delay);
          return;
        }
        stopGitHubSignIn();
        await session.refresh();
      } catch (error) {
        fail(error);
      }
    }
    timer = setTimeout(check, delay);
  } catch (error) {
    fail(error);
  }
}

async function submit() {
  if (mode.value === "github") return githubSignIn();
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
  <h1 v-if="!embedded">Configure GitHub Copilot</h1>
  <p class="page-intro">
    Sign in to use your Copilot access, or connect your own model provider.
  </p>
  <form v-if="session.status?.mode === 'signed-out'" @submit.prevent="submit">
    <fieldset v-if="!githubBusy" class="form-card" :disabled="session.busy">
      <legend class="sr-only">Sign-in method</legend>
      <div class="choice-group">
        <label class="choice choice-panel"
          ><input v-model="mode" type="radio" name="mode" value="github"> Sign
          In with GitHub</label
        >
        <label class="choice choice-panel"
          ><input v-model="mode" type="radio" name="mode" value="byok"> Bring
          Your Own Key</label
        >
      </div>
      <template v-if="mode === 'byok'">
        <label
          >Provider
          <select class="select-control" v-model="provider">
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="azure">Azure</option>
          </select>
        </label>
        <label :for="`${id}-url`"
          >Base URL
          <Input
            :id="`${id}-url`"
            v-model.trim="baseUrl"
            type="url"
            required
            placeholder="https://api.example.com/v1"
          /></label
        >
        <label :for="`${id}-model`"
          >Model <Input :id="`${id}-model`" v-model.trim="model" required /></label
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
      <Button type="submit">Sign in <ArrowRight /></Button>
    </fieldset>
    <div v-if="githubBusy" class="form-card">
      <template v-if="userCode">
        <strong>Enter this code on GitHub</strong>
        <div class="device-code">
          <code>{{ userCode }}</code
          ><Button type="button" size="sm" variant="ghost" @click="copyCode"
            ><Copy />Copy</Button
          >
        </div>
        <p v-if="copyNotice" role="status">{{ copyNotice }}</p>
        <Button as-child
          ><a :href="githubDeviceUrl" target="_blank" rel="noopener noreferrer"
            >Open GitHub <ExternalLink /></a
          ></Button
        >
        <p class="muted" role="status">
          Waiting for approval. This page will update automatically.
        </p>
      </template>
      <p v-else role="status">Requesting a GitHub sign-in code…</p>
      <Button
        v-if="userCode"
        type="button"
        variant="outline"
        @click="cancelGitHubSignIn"
        >Cancel</Button
      >
    </div>
  </form>
  <p v-else>Already signed in.</p>
  <p v-if="!embedded" class="page-footer"><RouterLink to="/">Back</RouterLink></p>
</template>
