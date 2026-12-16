<script setup lang="ts">
import { Info, LoaderCircle, Minus, Plus, SlidersHorizontal } from "@lucide/vue";
import { useEventListener } from "@vueuse/core";
import { appName, displayName, userGuideUrl } from "@workspace/core/contracts";
import { TooltipContent, TooltipProvider, TooltipRoot, TooltipTrigger } from "reka-ui";
import { computed, nextTick, onMounted, ref, watch, watchEffect } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import { version } from "../../../desktop/package.json";
import { providerNames, useSession } from "../account/session";
import { webActivity } from "../api/activity";
import { watchHostedDiagnostics } from "../api/hosted-diagnostics";
import { reviewActivity } from "../api/summary-queue";
import ApplicationPreferences from "../preferences/ApplicationPreferences.vue";
import { usePreferences } from "../preferences/preferences";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { useSidebarLists } from "../workspace/sidebar-lists";
import { useWorkspace } from "../workspace/workspace";
import ApplicationMenus from "./ApplicationMenus.vue";
import DesktopTitleBar from "./DesktopTitleBar.vue";
import { useUiZoom } from "./ui-zoom";

const desktop = window.desktopApi;
if (!desktop) useEventListener(document, ["click", "auxclick"], (event: MouseEvent) => {
  if (event.defaultPrevented || event.button > 1 || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"][href]');
  if (link) webActivity(link.href === userGuideUrl ? "openDocumentation" : "handOffLink")("completed");
});
const zoom = useUiZoom();
zoom.restore();
const sidebarLists = useSidebarLists();
sidebarLists.restore();
watchEffect(() => document.documentElement.style.setProperty("--ui-zoom", String(zoom.factor)));
useEventListener(window, "keydown", zoom.shortcut, { capture: true });
const zoomControls = ref<HTMLElement>();
watch(() => zoom.percent, async (percent) => {
  if (percent !== 100 || !zoomControls.value?.contains(document.activeElement)) return;
  await nextTick();
  document.querySelector<HTMLButtonElement>('[popovertarget="application-view"]')?.focus();
});
const preferences = ref<InstanceType<typeof ApplicationPreferences>>();
const about = ref<HTMLDialogElement>();
const session = useSession();
const settings = usePreferences();
const modelNoun = computed(() => settings.selectedModels.length > 1 ? "Models" : "Model");
const activityLabels = computed(() => {
  const { running, filesRunning, filesQueued, callsRunning, callsQueued } = reviewActivity.value;
  const labels: string[] = [];
  if (running)
    labels.push(`${running} ${running === 1 ? "review" : "reviews"} running`);
  if (filesRunning || filesQueued)
    labels.push(`${filesRunning} ${filesRunning === 1 ? "file" : "files"} in progress, ${filesQueued} not started`);
  if (running || filesRunning || filesQueued)
    labels.push(`${callsRunning} model ${callsRunning === 1 ? "call" : "calls"} in flight, ${callsQueued} queued`);
  return labels;
});
const connectionLabel = computed(() => {
  const status = session.status;
  if (session.progress) return session.progress;
  if (!status) return "Connection unavailable";
  if (status.needsReconnect) return "GitHub Copilot: sign in again";
  if (status.mode === "github") return `GitHub Copilot: ${status.login || "username unavailable"}`;
  if (status.mode === "byok") return `${status.provider ? providerNames[status.provider] : "Model provider"}: connected`;
  return "Signed out";
});
const workspace = useWorkspace();
const profile = useWorkspaceProfile();
const caption = computed(() => workspace.selectedPull?.title ? `${displayName} — ${workspace.selectedPull.title}` : displayName);
watchEffect(() => { document.title = caption.value; });
const route = useRoute();
const router = useRouter();
const connectionStep = { path: "/setup", query: { step: "connection" } };
const setupGeneration = ref(0);
watch(() => session.status, (status, previous) => {
  const signedOut = status?.mode === "signed-out" && previous && previous.mode !== "signed-out";
  if (!signedOut && !(status?.needsReconnect && !previous?.needsReconnect)) return;
  setupGeneration.value++;
  void router.replace(connectionStep);
});
const homeLayout = computed(() => {
  if (route.path !== "/" || !session.status || !profile.ready) return;
  if (session.status?.mode === "signed-out") return "welcome-shell";
  if (workspace.connectedRepositories.length) return "workspace-shell";
});
const inWorkspace = computed(() => homeLayout.value === "workspace-shell");
watch([preferences, () => route.query.preferences, () => profile.ready, () => session.status], ([dialog, section, ready, status]) => {
  if (!ready || !status || section !== "accounts") return;
  if (!inWorkspace.value) {
    void router.replace(connectionStep);
    return;
  }
  if (!dialog) return;
  void dialog.open("accounts");
  void router.replace({ path: route.path, query: { ...route.query, preferences: undefined } });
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

// Apply device settings immediately, even offline. Only fixed startup
// outcomes may be reported once the host confirms existing consent.
const zoomRestoreFailed = !!zoom.notice;
const themeRestoreFailed = !!themeNotice.value;
const sidebarRestoreFailed = !!sidebarLists.notice;
function reportStartup() {
  if (zoomRestoreFailed) webActivity("restoreZoom")("failed");
  if (themeRestoreFailed) webActivity("restoreTheme")("failed");
  if (sidebarRestoreFailed) webActivity("restoreSidebarLists")("failed");
}
if (desktop) reportStartup();
else watchHostedDiagnostics(profile, reportStartup);

watchEffect(() => {
  document.documentElement.dataset.theme = theme.value;
});

function setTheme(value: "dark" | "light") {
  try {
    localStorage.setItem(themeKey, value);
    theme.value = value;
    themeNotice.value = "";
    webActivity("saveTheme")("completed");
    return true;
  } catch (error) {
    webActivity("saveTheme")("failed", undefined, error);
    storageUnavailable(error);
    return false;
  }
}

onMounted(() => {
  void profile.load();
  void session.refresh();
});
</script>

<template>
  <DesktopTitleBar
    v-if="desktop"
    :caption="caption"
    :show-menus="inWorkspace"
    :control-window="desktop.controlWindow"
    @preferences="preferences?.open()"
    @about="about?.showModal()"
  />
  <header
    v-if="!desktop"
    class="app-bar"
  >
    <RouterLink to="/" class="brand"
      ><img src="/favicon-32x32.png" width="26" height="26" alt="">{{
        displayName
      }}</RouterLink
    >
    <span class="shell-context">{{ inWorkspace ? `${workspace.terms.title}s` : "Review workspace" }}</span>
    <nav class="bar-tools" aria-label="Application">
      <ApplicationMenus :in-workspace="inWorkspace" @preferences="preferences?.open()" />
      <Button
        v-if="inWorkspace"
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Preferences"
        aria-keyshortcuts="Control+P"
        title="Preferences (Ctrl + P)"
        @click="preferences?.open()"
      ><SlidersHorizontal /></Button>
      <Button
        v-if="inWorkspace"
        type="button"
        size="icon-sm"
        variant="ghost"
        :aria-label="`About ${displayName}`"
        :title="`About ${displayName}`"
        @click="about?.showModal()"
        ><Info /></Button
      >
    </nav>
  </header>
  <main :class="homeLayout ?? 'form-page'">
    <p v-if="zoom.notice" class="notice" role="status">{{ zoom.notice }}</p>
    <p v-if="themeNotice" class="notice" role="status">{{ themeNotice }}</p>
    <p v-if="sidebarLists.notice" class="notice" role="status">{{ sidebarLists.notice }}</p>
    <p v-if="session.statusError" class="notice" role="alert">{{ session.statusError }}</p>
    <p v-if="profile.notice" class="notice" role="status">{{ profile.notice }}</p>
    <div v-if="profile.error" class="notice">
      <p role="alert">{{ profile.error }}</p>
      <Button size="sm" variant="outline" @click="profile.load()"
        >Retry loading preferences</Button
      >
      <Button v-if="profile.migrationFailed" size="sm" variant="outline" @click="profile.load(true)">Use default workspace settings</Button>
    </div>
    <p v-else-if="!profile.ready" class="notice" role="status">Loading workspace preferences…</p>
    <RouterView v-else-if="session.status" :key="setupGeneration" />
    <Button v-else-if="!session.busy" variant="outline" @click="session.refresh()"
      >Retry account check</Button
    >
  </main>
  <footer class="status-bar">
    <div class="flex flex-wrap items-center">
      <span role="status">{{ modelNoun }}: <button type="button" class="status-model" :disabled="!inWorkspace" aria-haspopup="dialog" :aria-label="`Change review ${modelNoun.toLowerCase()}: ${settings.modelLabel}`" :title="`Change review ${modelNoun.toLowerCase()}`" @click="preferences?.open('model')">{{ settings.modelLabel }}</button></span>
      <span role="status" aria-atomic="true" class="status-items tabular-nums">
        <span v-for="(label, index) in activityLabels" :key="index" class="inline-flex items-center gap-1">
          <LoaderCircle v-if="index === 0" aria-hidden="true" class="size-3 text-primary motion-safe:animate-spin" />
          {{ label }}
        </span>
      </span>
      <span id="pr-refresh-status" role="status" class="status-items"></span>
    </div>
    <fieldset v-if="zoom.percent !== 100" ref="zoomControls" class="status-zoom">
      <legend class="sr-only">UI zoom</legend>
      <button type="button" aria-label="Zoom out" title="Zoom out (Ctrl + -)" :disabled="!zoom.canZoomOut" @click="zoom.zoomOut"><Minus aria-hidden="true" /></button>
      <TooltipProvider :delay-duration="200">
        <TooltipRoot>
          <TooltipTrigger as-child>
            <button type="button" :aria-label="`Zoom ${zoom.percent}%. Reset to 100%`" @click="zoom.reset">{{ zoom.percent }}%</button>
          </TooltipTrigger>
          <TooltipContent position-strategy="absolute" side="top" :side-offset="4" :collision-padding="8" class="rounded border bg-secondary px-2 py-1 text-xs text-foreground shadow-sm">
            Reset zoom to 100% (Ctrl + 0)
          </TooltipContent>
        </TooltipRoot>
      </TooltipProvider>
      <button type="button" aria-label="Zoom in" title="Zoom in (Ctrl + +)" :disabled="!zoom.canZoomIn" @click="zoom.zoomIn"><Plus aria-hidden="true" /></button>
    </fieldset>
    <button v-if="profile.ready && session.connected" type="button" class="status-model" :disabled="!inWorkspace" aria-haspopup="dialog"
      :aria-label="`Open account preferences: ${connectionLabel}`" title="Open account preferences"
      @click="preferences?.open('accounts')">{{ connectionLabel }}</button>
    <RouterLink v-else-if="profile.ready && session.status && !session.busy" class="status-model" :to="connectionStep"
      :aria-label="`Open account setup: ${connectionLabel}`" title="Open account setup">{{ connectionLabel }}</RouterLink>
    <span v-else role="status"><span class="sr-only">Account connection: </span><strong>{{ connectionLabel }}</strong></span>
  </footer>
  <ApplicationPreferences v-if="inWorkspace" ref="preferences" :theme="theme" :set-theme="setTheme" :theme-notice="themeNotice" />
  <dialog ref="about" class="compact-dialog" aria-labelledby="about-title">
    <header class="preferences-header"><h2 id="about-title">About {{ displayName }}</h2></header>
    <div class="about-details">
      <img src="/android-chrome-192x192.png" alt="" width="48" height="48">
      <div><strong>{{ displayName }}</strong><p>Version {{ version }}</p></div>
    </div>
    <p class="px-6 pb-4 text-sm">{{ displayName }} helps you understand changes to your codebase, whether you're working on a pushed branch or reviewing a pull or merge request. Follow an explanation into the diff and check it yourself. Hodges doesn't change code or post comments.</p>
    <form method="dialog" class="preferences-footer">
      <Button type="submit" size="sm">OK</Button>
    </form>
  </dialog>
</template>
