<script setup lang="ts">
import { appName, displayName } from "@workspace/core/contracts";
import { computed, onMounted, ref, watchEffect } from "vue";
import { RouterLink, RouterView, useRoute } from "vue-router";
import DesktopTitleBar from "./components/DesktopTitleBar.vue";
import { useSession } from "./stores/session";
import { useWorkspace } from "./stores/workspace";

const desktop = window.desktopApi;
const session = useSession();
const workspace = useWorkspace();
const route = useRoute();
const homeLayout = computed(() => {
  if (route.path !== "/") return;
  if (workspace.repositories.length) return "workspace-shell";
  if (session.status?.mode === "signed-out") return "welcome-shell";
});
const themeKey = `${appName}.theme`;
const theme = ref<"light" | "dark">("dark");
const themeNotice = ref("");

function storageUnavailable(error: unknown) {
  if (!(error instanceof DOMException)) throw error;
  themeNotice.value = "Theme preferences can't be saved on this device.";
}

try {
  if (localStorage.getItem(themeKey) === "light") theme.value = "light";
} catch (error) {
  storageUnavailable(error);
}

watchEffect(() => {
  document.documentElement.dataset.theme = theme.value;
});

function toggleTheme() {
  theme.value = theme.value === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(themeKey, theme.value);
    themeNotice.value = "";
  } catch (error) {
    storageUnavailable(error);
  }
}

onMounted(() => {
  void session.refresh();
});
</script>

<template>
  <DesktopTitleBar
    v-if="desktop"
    :control-window="desktop.controlWindow"
    :theme="theme"
    @toggle-theme="toggleTheme"
  />
  <main :class="homeLayout">
    <header v-if="!desktop && session.status && homeLayout !== 'welcome-shell'">
      <RouterLink to="/" class="brand">{{ displayName }}</RouterLink>
      <div class="actions">
        <RouterLink to="/connection">Connection Settings</RouterLink>
        <button type="button" class="secondary" @click="toggleTheme">Switch to {{ theme === "dark" ? "Light" : "Dark" }} Theme</button>
      </div>
    </header>
    <p v-if="themeNotice" role="status">{{ themeNotice }}</p>
    <p v-if="session.error" role="alert">{{ session.error }}</p>
    <div v-if="workspace.error"><p role="alert">{{ workspace.error }}</p><button type="button" @click="workspace.load()">Retry Storage</button></div>
    <RouterView v-else-if="session.status" />
    <p v-else-if="session.busy" role="status">Checking sign-in status…</p>
    <button v-else type="button" @click="session.refresh()">Retry Status Check</button>
  </main>
</template>
