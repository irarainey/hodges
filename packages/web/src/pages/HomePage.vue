<script setup lang="ts">
import { displayName } from "@workspace/core/contracts";
import { onMounted } from "vue";
import { RouterLink, useRouter } from "vue-router";
import logo from "../../../../images/logo-small.png";
import { useSession } from "../stores/session";
import { useWorkspace } from "../stores/workspace";
import PullWorkspace from "./PullWorkspace.vue";

const workspace = useWorkspace();
const session = useSession();
const router = useRouter();
onMounted(() => {
  if (!workspace.repositories.length && session.status?.mode !== "signed-out")
    void router.replace("/setup");
});
</script>

<template>
  <PullWorkspace v-if="workspace.repositories.length" />
  <div v-else-if="session.status?.mode === 'signed-out'" class="welcome">
    <img :src="logo" :alt="displayName">
    <RouterLink to="/setup" class="button">Setup</RouterLink>
  </div>
</template>
