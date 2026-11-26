<script setup lang="ts">
import { type Credentials, githubDeviceUrl } from "@workspace/core/contracts";
import { onBeforeUnmount, ref, watch } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { useApiClient } from "../api/injection";
import { useSession } from "../stores/session";

const router = useRouter();
const api = useApiClient();
const session = useSession();
const mode = ref<Credentials["mode"]>("github");
const githubBusy = ref(false);
const userCode = ref("");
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
    session.error = error instanceof Error ? error.message : "GitHub sign-in failed.";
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
        if (await session.refresh()) await router.replace("/");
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
  if (await session.signIn({
    mode: "byok", provider: provider.value, baseUrl: baseUrl.value,
    apiKey: apiKey.value, model: model.value,
  })) {
    apiKey.value = "";
    await router.replace("/");
  }
}
</script>

<template>
  <h1>Sign In</h1>
  <form v-if="session.status?.mode === 'signed-out'" @submit.prevent="submit">
    <fieldset :disabled="session.busy || githubBusy">
      <legend>Sign-in method</legend>
      <div class="actions">
        <label class="choice choice-panel"><input v-model="mode" type="radio" name="mode" value="github" /> Sign In with GitHub</label>
        <label class="choice choice-panel"><input v-model="mode" type="radio" name="mode" value="byok" /> Bring Your Own Key</label>
      </div>
      <template v-if="mode === 'byok'">
        <label>Provider
          <select v-model="provider">
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="azure">Azure</option>
          </select>
        </label>
        <label>Base URL <input v-model.trim="baseUrl" type="url" required placeholder="https://api.example.com/v1" /></label>
        <label>Model <input v-model.trim="model" required /></label>
        <label>API key <input v-model.trim="apiKey" type="password" autocomplete="off" required /></label>
      </template>
      <button v-if="!githubBusy" type="submit">Sign In</button>
    </fieldset>
    <template v-if="githubBusy">
      <p v-if="userCode" role="status">Open <a :href="githubDeviceUrl" target="_blank" rel="noopener noreferrer">github.com/login/device</a> and enter <strong>{{ userCode }}</strong>. This page will update when you approve.</p>
      <p v-else role="status">Requesting a GitHub sign-in code…</p>
      <button v-if="userCode" type="button" @click="cancelGitHubSignIn">Cancel</button>
    </template>
  </form>
  <p v-else>Already signed in.</p>
  <RouterLink to="/">Back to connection</RouterLink>
</template>
