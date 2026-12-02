<script setup lang="ts">
import { Copy, ExternalLink } from "@lucide/vue";
import { githubDeviceUrl } from "@workspace/core/contracts";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { webActivity } from "../api/activity";
import { useSession } from "./session";

const session = useSession();
const codeElement = ref<HTMLElement>();
const copyFailed = ref(false);
watch(() => session.githubCode, () => { copyFailed.value = false; });
async function copyCode() {
  const finish = webActivity("copyDeviceCode");
  const element = codeElement.value;
  const code = element?.textContent;
  if (!element || !code || code !== session.currentGitHubCode()) {
    finish("denied");
    copyFailed.value = true;
    return;
  }
  try {
    if (window.desktopApi) await window.desktopApi.copyGitHubUserCode(code);
    else await navigator.clipboard.writeText(code);
    finish("completed");
    if (code === session.currentGitHubCode()) copyFailed.value = false;
  } catch (error) {
    finish("failed", undefined, error);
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
</script>

<template>
  <div class="form-card">
    <template v-if="session.githubCode">
      <strong>Enter this code on GitHub</strong>
      <div class="device-code">
        <code ref="codeElement">{{ session.githubCode.userCode }}</code>
        <Button type="button" size="sm" variant="ghost" @click="copyCode"><Copy />Copy code</Button>
      </div>
      <p v-if="copyFailed" role="status" class="notice">Could not copy the code. Select it and copy it manually.</p>
      <Button as-child>
        <a :href="githubDeviceUrl" target="_blank" rel="noopener noreferrer" @click="openGitHub"
          >Open GitHub <ExternalLink /></a>
      </Button>
      <p class="muted" role="status">
        Enter the code before {{ new Date(session.githubCode.expiresAt).toLocaleTimeString() }}. Waiting for approval.
      </p>
      <Button type="button" variant="outline" @click="session.startGitHubSignIn(true)">Get a new code</Button>
      <Button type="button" variant="outline" @click="session.cancelGitHubSignIn()">Cancel</Button>
    </template>
    <p v-else role="status">Requesting a GitHub sign-in code…</p>
  </div>
</template>
