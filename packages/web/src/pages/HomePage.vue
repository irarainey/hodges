<script setup lang="ts">
import { displayName } from "@workspace/core/contracts";
import { watchEffect } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import logo from "../../../../images/logo-small.png";
import { useSession } from "../stores/session";
import { useWorkspace } from "../stores/workspace";
import PullWorkspace from "./PullWorkspace.vue";

const workspace = useWorkspace();
const session = useSession();
const router = useRouter();
watchEffect(() => {
  if (!workspace.repositories.length && session.status?.mode !== "signed-out")
    void router.replace("/setup");
});
</script>

<template>
  <PullWorkspace v-if="workspace.repositories.length" />
  <div v-else-if="session.status?.mode === 'signed-out'" class="welcome">
    <img :src="logo" :alt="displayName">
    <Button as-child size="lg"
      ><RouterLink to="/setup">Setup</RouterLink></Button
    >
  </div>
</template>
