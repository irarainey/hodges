<script setup lang="ts">
import { displayName } from "@workspace/core/contracts";
import { computed, onBeforeUnmount, watch } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import logo from "../../../../images/logo-512.png";
import { useSession } from "../account/session";
import RepositoryWorkspace from "../workspace/RepositoryWorkspace.vue";
import { useWorkspace } from "../workspace/workspace";

const workspace = useWorkspace();
const session = useSession();
const router = useRouter();
const visitedRepositories = computed<string[]>((previous = []) =>
  workspace.connectedRepositories.filter(url => url === workspace.selectedRepository || previous.includes(url)),
);
onBeforeUnmount(() => {
  workspace.queueCollapsed = false;
  workspace.mobileQueueVisible = true;
});
watch([() => workspace.connectedRepositories.length, () => session.connected], ([count, connected], [previous]) => {
  if (session.status?.needsReconnect) void router.replace({ path: "/setup", query: { step: "connection" } });
  else if (!count && connected)
    void router.replace(previous || workspace.repositories.length ? { path: "/setup", query: { step: "repositories" } } : "/setup");
}, { immediate: true });
</script>

<template>
  <div v-if="session.status?.mode === 'signed-out'" class="welcome">
    <img :src="logo" :alt="displayName">
    <p class="max-w-prose px-4 text-center text-muted-foreground">Understand a pull or merge request, even when a coding agent changes dozens of files. Explanations stay here, not in repository comments. Only read access is needed.</p>
    <Button as-child size="lg"
      ><RouterLink to="/setup">Set up Hodges</RouterLink></Button
    >
  </div>
  <template v-else-if="session.connected">
    <RepositoryWorkspace v-for="url in visitedRepositories" :key="url" :repository="url" />
  </template>
</template>
