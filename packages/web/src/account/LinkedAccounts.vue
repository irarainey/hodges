<script setup lang="ts">
import { Radio } from "@lucide/vue";
import { onBeforeUnmount, onMounted, ref, useId } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import LoadingStatus from "@/components/ui/LoadingStatus.vue";
import { useApiClient } from "../api/injection";
import GitHubDeviceChallenge from "./GitHubDeviceChallenge.vue";
import { providerNames, useSession } from "./session";

const api = useApiClient();
const session = useSession();
onMounted(() => { session.error = ""; });
const testHelp = useId();
const running = ref(false);
const output = ref("");
const result = ref("");
const failed = ref(false);
let controller: AbortController | undefined;

async function test() {
  if (running.value) return;
  session.error = "";
  const request = new AbortController();
  controller = request;
  running.value = true;
  failed.value = false;
  output.value = "";
  result.value = "Testing connection…";
  try {
    await api.testConnection((text) => {
      output.value += text;
    }, request.signal);
    result.value = "Connection test passed.";
  } catch (cause) {
    failed.value = !request.signal.aborted;
    result.value = request.signal.aborted
      ? "Connection test cancelled."
      : cause instanceof Error
        ? cause.message
        : "Connection failed.";
  } finally {
    controller = undefined;
    running.value = false;
  }
}

async function signOut() {
  if (await session.signOut()) {
    output.value = "";
    result.value = "";
  }
}

function reconnect() {
  output.value = "";
  result.value = "";
  return session.startGitHubSignIn(true);
}

onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <h3 class="eyebrow">Account</h3>
  <template v-if="session.status && session.status.mode !== 'signed-out'">
    <div v-if="!session.progress" class="settings-heading">
      <strong>{{ session.status.mode === "github" ? "GitHub Copilot" : session.status.provider ? providerNames[session.status.provider] : "Model provider" }}</strong>
      <Badge
        variant="secondary"
        :class="{ positive: session.status.mode === 'byok' || !!session.status.login }"
        >{{
          session.status.needsReconnect ? "Sign in again" : session.status.mode === "github" && !session.status.login ? "Not verified" : "Connected"
        }}</Badge
      >
    </div>
    <GitHubDeviceChallenge v-if="session.githubPending" />
    <LoadingStatus v-else-if="session.progress">{{ session.progress }}</LoadingStatus>
    <template v-else>
      <p>
        <template v-if="session.status.needsReconnect">GitHub no longer accepts this sign-in. Choose Reconnect GitHub to get a new code.</template>
        <template v-else-if="session.status.mode === 'github'">{{ session.status.login ? `Signed in as @${session.status.login}.` : "GitHub sign-in saved; account could not be verified." }}</template>
        <template v-else>Connected to your model provider<span v-if="session.status.model"> ({{ session.status.model }})</span>.</template>
      </p>
      <p :id="testHelp" class="muted">The test sends a sample diff to your default model, not your code. It may use your Copilot allowance or incur API charges.</p>
      <div class="action-row">
        <Button v-if="session.status.mode === 'github'" type="button" :disabled="running || session.busy" :aria-describedby="`${testHelp}-reconnect`"
          @click="reconnect">Reconnect GitHub</Button>
        <Button type="button" :aria-describedby="testHelp" :disabled="running || session.busy || session.status.needsReconnect" @click="test"
          ><Radio />Test connection</Button
        >
        <Button
          v-if="running"
          type="button"
          variant="outline"
          @click="controller?.abort()"
          >Cancel test</Button
        >
        <Button
          type="button"
          variant="ghost"
          :disabled="running || session.busy"
          :aria-describedby="`${testHelp}-sign-out`"
          @click="signOut"
          >Sign out</Button
        >
      </div>
      <p v-if="session.githubReconnects && session.status.login && !session.error" role="status" class="notice success">GitHub reconnected.</p>
      <p v-if="session.status.mode === 'github'" :id="`${testHelp}-reconnect`" class="muted">Approving a new GitHub code clears this session’s reviews and conversations but keeps your repository connections.</p>
      <p :id="`${testHelp}-sign-out`" class="muted">Signing out clears your credentials, reviews and conversations. Your repository list stays, but you’ll need to reconnect each repository.</p>
      <p v-if="result" class="notice" :role="failed ? 'alert' : 'status'">
        {{ result }}
      </p>
      <pre v-if="output" class="probe-output">{{ output }}</pre>
    </template>
  </template>
  <p v-else-if="session.busy" role="status">Checking account…</p>
  <Button v-else type="button" variant="outline" @click="session.refresh()">Retry account check</Button>
  <p v-if="session.error" role="alert" class="notice">{{ session.error }}</p>
</template>
