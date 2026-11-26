<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { RouterLink } from "vue-router";
import { useApiClient } from "../api/injection";
import { useSession } from "../stores/session";

const api = useApiClient();
const session = useSession();
const running = ref(false);
const output = ref("");
const result = ref("");
let controller: AbortController | undefined;

async function test() {
  if (running.value) return;
  const request = new AbortController();
  controller = request;
  running.value = true;
  output.value = "";
  result.value = "Testing connection…";
  try {
    await api.testConnection((text) => {
      output.value += text;
    }, request.signal);
    result.value = "Connection successful.";
  } catch (cause) {
    result.value = request.signal.aborted
      ? "Test canceled."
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

onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <h1>Connection</h1>
  <p><RouterLink to="/">Back to Workspace</RouterLink></p>
  <template v-if="session.status?.mode === 'signed-out'">
    <p>Signed out. Connect a GitHub account or use your own API key.</p>
    <RouterLink class="button" to="/sign-in">Sign In</RouterLink>
  </template>
  <template v-else>
    <p>Signed in with <strong>{{ session.status?.mode === "github" ? "GitHub" : "your API key" }}</strong>.</p>
    <div class="actions">
      <button type="button" :disabled="running || session.busy" @click="test">Test Connection</button>
      <button v-if="running" type="button" class="secondary" @click="controller?.abort()">Cancel</button>
      <button type="button" class="secondary" :disabled="running || session.busy" @click="signOut">Sign Out</button>
    </div>
    <p role="status">{{ result }}</p>
    <pre v-if="output">{{ output }}</pre>
  </template>
</template>
