<script setup lang="ts">
import { ArrowLeft, Plug, Radio } from "@lucide/vue";
import { onBeforeUnmount, ref } from "vue";
import { RouterLink } from "vue-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useApiClient } from "../api/injection";
import { useSession } from "../stores/session";

const api = useApiClient();
const session = useSession();
const running = ref(false);
const output = ref("");
const result = ref("");
const failed = ref(false);
let controller: AbortController | undefined;

async function test() {
  if (running.value) return;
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
    result.value = "Connection successful.";
  } catch (cause) {
    failed.value = !request.signal.aborted;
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
  <Button as-child size="sm" variant="ghost"
    ><RouterLink to="/"><ArrowLeft />Workspace</RouterLink></Button
  >
  <p class="eyebrow">Settings</p>
  <h1>Connection settings</h1>
  <p class="page-intro">
    Manage the model connection Hodges uses for review summaries.
  </p>
  <section class="form-card" aria-label="Model connection">
    <div class="settings-heading">
      <Plug aria-hidden="true" />
      <h2>Model connection</h2>
      <Badge
        variant="secondary"
        :class="{ positive: session.status?.mode !== 'signed-out' }"
        >{{
          session.status?.mode === "signed-out" ? "Signed out" : "Connected"
        }}</Badge
      >
    </div>
    <template v-if="session.status?.mode === 'signed-out'">
      <p class="muted">Connect a GitHub account or use your own API key.</p>
      <Button as-child><RouterLink to="/sign-in">Sign in</RouterLink></Button>
    </template>
    <template v-else>
      <p>
        Signed in with
        <strong>{{
          session.status?.mode === "github" ? "GitHub" : "your API key"
        }}</strong
        >.
      </p>
      <div class="action-row">
        <Button type="button" :disabled="running || session.busy" @click="test"
          ><Radio />Test connection</Button
        >
        <Button
          v-if="running"
          type="button"
          variant="outline"
          @click="controller?.abort()"
          >Cancel</Button
        >
        <Button
          type="button"
          variant="ghost"
          :disabled="running || session.busy"
          @click="signOut"
          >Sign out</Button
        >
      </div>
      <p v-if="result" class="notice" :role="failed ? 'alert' : 'status'">
        {{ result }}
      </p>
      <pre v-if="output" class="probe-output">{{ output }}</pre>
    </template>
  </section>
</template>
