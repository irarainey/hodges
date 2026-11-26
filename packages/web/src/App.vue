<script setup lang="ts">
import { Moon, Settings2, SlidersHorizontal, Sun } from "@lucide/vue";
import { appName, displayName } from "@workspace/core/contracts";
import { computed, onMounted, ref, watchEffect } from "vue";
import { RouterLink, RouterView, useRoute } from "vue-router";
import { Button } from "@/components/ui/button";
import ApplicationPreferences from "./components/ApplicationPreferences.vue";
import DesktopTitleBar from "./components/DesktopTitleBar.vue";
import { useSession } from "./stores/session";
import { useWorkspace } from "./stores/workspace";

const desktop = window.desktopApi;
const preferences = ref<InstanceType<typeof ApplicationPreferences>>();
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
    @preferences="preferences?.open()"
  />
  <header
    v-if="!desktop && session.status && homeLayout !== 'welcome-shell'"
    class="app-bar"
  >
    <RouterLink to="/" class="brand"
      ><img src="/favicon-96x96.png" width="26" height="26" alt="">{{
        displayName
      }}</RouterLink
    >
    <span class="shell-context">Code review</span>
    <nav class="bar-tools" aria-label="Application">
      <Button as-child size="sm" variant="ghost"
        ><RouterLink to="/connection"
          ><Settings2 />Connection settings</RouterLink
        ></Button
      >
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Application preferences"
        title="Application preferences"
        @click="preferences?.open()"
      ><SlidersHorizontal /></Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        :aria-label="`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`"
        :title="`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`"
        @click="toggleTheme"
        ><Sun v-if="theme === 'dark'" /><Moon v-else /></Button
      >
    </nav>
  </header>
  <main :class="homeLayout ?? 'form-page'">
    <p v-if="themeNotice" class="notice" role="status">{{ themeNotice }}</p>
    <p v-if="session.error" class="notice" role="alert">{{ session.error }}</p>
    <div v-if="workspace.error" class="notice">
      <p role="alert">{{ workspace.error }}</p>
      <Button size="sm" variant="outline" @click="workspace.load()"
        >Retry storage check</Button
      >
    </div>
    <RouterView v-else-if="session.status" />
    <p v-else-if="session.busy" class="notice" role="status">
      Checking sign-in status…
    </p>
    <Button v-else variant="outline" @click="session.refresh()"
      >Retry status check</Button
    >
  </main>
  <footer class="status-bar" role="status" aria-label="Review connection">
    <span>Review model: <strong>{{ session.status?.model ?? (session.status?.mode === "github" ? session.reviewModel ?? "Copilot default" : "None") }}</strong></span>
    <span>Copilot account: <strong>{{ session.status?.mode === "github" ? (session.status.login ? `@${session.status.login}` : "Account unavailable") : session.status?.mode === "byok" ? "Not used (API key)" : "Not signed in" }}</strong></span>
  </footer>
  <ApplicationPreferences ref="preferences" />
</template>
