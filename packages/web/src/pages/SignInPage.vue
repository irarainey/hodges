<script setup lang="ts">
import { ArrowRight, Copy, ExternalLink } from "@lucide/vue";
import { type Credentials, githubDeviceUrl } from "@workspace/core/contracts";
import { computed, ref, useId, watch } from "vue";
import { RouterLink } from "vue-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { providerNames, useSession } from "../stores/session";

defineProps<{ embedded?: boolean }>();
const id = useId();
const session = useSession();
const mode = ref<Credentials["mode"]>("github");
const codeElement = ref<HTMLElement>();
const copyFailed = ref(false);
watch(() => session.githubCode, () => { copyFailed.value = false; });
async function copyCode() {
  const element = codeElement.value;
  const code = element?.textContent;
  if (!element || !code || code !== session.currentGitHubCode()) {
    copyFailed.value = true;
    return;
  }
  try {
    if (window.desktopApi) await window.desktopApi.copyGitHubUserCode(code);
    else await navigator.clipboard.writeText(code);
    if (code === session.currentGitHubCode()) copyFailed.value = false;
  } catch {
    if (code !== session.currentGitHubCode()) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    copyFailed.value = true;
  }
}
function openGitHub(event: MouseEvent) {
  if (!session.currentGitHubCode()) event.preventDefault();
}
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
  <p class="page-intro">
    Sign in to use your Copilot access, or connect your own model provider.
  </p>
  <form v-if="session.status?.mode === 'signed-out'" @submit.prevent="submit">
    <fieldset v-if="!session.githubPending" class="form-card" :disabled="session.busy">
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
    <div v-if="session.githubPending" class="form-card">
      <template v-if="session.githubCode">
        <strong>Enter this code on GitHub</strong>
        <div class="device-code">
          <code ref="codeElement">{{ session.githubCode.userCode }}</code
          ><Button type="button" size="sm" variant="ghost" @click="copyCode"
            :title="copyFailed ? 'Not copied. Copy the displayed code manually.' : undefined"
            ><Copy />{{ copyFailed ? "Copy manually" : "Copy" }}</Button
          >
        </div>
        <Button as-child
          ><a :href="githubDeviceUrl" target="_blank" rel="noopener noreferrer" @click="openGitHub"
            >Open GitHub <ExternalLink /></a
          ></Button
        >
        <p class="muted" role="status">
          Enter the code before {{ new Date(session.githubCode.expiresAt).toLocaleTimeString() }}. Waiting for approval.
        </p>
        <Button type="button" variant="outline" @click="session.startGitHubSignIn(true)">Get a new code</Button>
      </template>
      <p v-else role="status">Requesting a GitHub sign-in code…</p>
      <Button
        v-if="session.githubCode"
        type="button"
        variant="outline"
        @click="session.signOut()"
        >Cancel</Button
      >
    </div>
  </form>
  <p v-else>Already signed in.</p>
  <p v-if="!embedded" class="page-footer"><RouterLink to="/">Back</RouterLink></p>
</template>
