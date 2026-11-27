<script setup lang="ts">
import { displayName } from "@workspace/core/contracts";
import { watch } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import logo from "../../../../images/logo-512.png";
import { useSession } from "../stores/session";
import { useWorkspace } from "../stores/workspace";
import PullWorkspace from "./PullWorkspace.vue";

const workspace = useWorkspace();
const session = useSession();
const router = useRouter();
watch([() => workspace.repositories.length, () => session.status?.mode], ([count, mode], [previous]) => {
  if (!count && mode && mode !== "signed-out")
    void router.replace(previous ? { path: "/setup", query: { step: "repositories" } } : "/setup");
}, { immediate: true });
</script>

<template>
  <div v-if="session.status?.mode === 'signed-out'" class="welcome">
    <img :src="logo" :alt="displayName">
    <Button as-child size="lg"
      ><RouterLink to="/setup">Setup</RouterLink></Button
    >
  </div>
  <PullWorkspace v-else-if="workspace.repositories.length" />
</template>
