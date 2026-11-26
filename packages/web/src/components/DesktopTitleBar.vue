<script setup lang="ts">
import { type DesktopBridge, displayName } from "@workspace/core/contracts";
import { ref } from "vue";
import { RouterLink } from "vue-router";

const props = defineProps<{
  controlWindow: (
    ...args: Parameters<DesktopBridge["controlWindow"]>
  ) => Promise<void>;
  theme: "light" | "dark";
}>();
const emit = defineEmits<{ toggleTheme: []; preferences: [] }>();
const fileMenu = ref<HTMLElement>();
const viewMenu = ref<HTMLElement>();
const notice = ref("");

function switchOpenMenu(event: PointerEvent) {
  const button = event.currentTarget;
  if (
    event.pointerType === "mouse" &&
    button instanceof HTMLButtonElement &&
    button.parentElement?.querySelector(":popover-open") &&
    !button.popoverTargetElement?.matches(":popover-open")
  ) {
    button.click();
  }
}

async function act(action: Parameters<DesktopBridge["controlWindow"]>[0]) {
  fileMenu.value?.hidePopover();
  notice.value = "";
  try {
    await props.controlWindow(action);
  } catch {
    notice.value = "The window command could not be completed.";
  }
}

function toggleTheme() {
  viewMenu.value?.hidePopover();
  emit("toggleTheme");
}
</script>

<template>
  <header class="titlebar">
    <img
      src="/favicon-96x96.png"
      alt=""
      width="16"
      height="16"
      draggable="false"
    >
    <nav aria-label="Application">
      <button
        type="button"
        popovertarget="titlebar-file"
        @pointerenter="switchOpenMenu"
      >
        File
      </button>
      <div ref="fileMenu" id="titlebar-file" popover>
        <RouterLink to="/" @click="fileMenu?.hidePopover()"
          >Workspace</RouterLink
        >
        <RouterLink to="/connection" @click="fileMenu?.hidePopover()"
          >Connection settings</RouterLink
        >
        <button type="button" @click="fileMenu?.hidePopover(); emit('preferences')">
          Application preferences…
        </button>
        <button type="button" @click="act('close')">Close Window</button>
      </div>
      <button
        type="button"
        popovertarget="titlebar-view"
        @pointerenter="switchOpenMenu"
      >
        View
      </button>
      <div ref="viewMenu" id="titlebar-view" popover>
        <button type="button" @click="toggleTheme">
          Switch to {{ theme === "dark" ? "Light" : "Dark" }} Theme
        </button>
      </div>
    </nav>
    <span class="caption">{{ displayName }}</span>
    <div class="controls">
      <button
        type="button"
        aria-label="Minimise"
        title="Minimise"
        @click="act('minimize')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12" /></svg>
      </button>
      <button
        type="button"
        aria-label="Maximise or restore"
        title="Maximise / Restore"
        @click="act('toggle-maximize')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="3" y="3" width="10" height="10" rx="0.75" />
        </svg>
      </button>
      <button
        type="button"
        class="close"
        aria-label="Close"
        title="Close"
        @click="act('close')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m3 3 10 10m0-10L3 13" />
        </svg>
      </button>
    </div>
  </header>
  <p v-if="notice" role="alert">{{ notice }}</p>
</template>

<style scoped>
.titlebar {
  flex: none;
  border-bottom: 1px solid var(--border);
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  height: 36px;
  color: var(--foreground);
  background: var(--panel);
  font:
    12px system-ui,
    sans-serif;
  user-select: none;
  -webkit-app-region: drag;
}
.titlebar:has(:popover-open),
nav,
.controls {
  -webkit-app-region: no-drag;
}
img {
  margin-inline: 12px;
}
nav,
.controls {
  display: flex;
  height: 100%;
}
.controls {
  margin-inline-start: auto;
  color: var(--muted-foreground);
}
button,
a {
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  padding-inline: 12px;
  cursor: default;
}
button:hover,
a:hover,
button:focus-visible,
a:focus-visible {
  background: var(--accent);
}
button:focus-visible,
a:focus-visible {
  outline-offset: -2px;
}
.caption {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  font-weight: 500;
  pointer-events: none;
}
.controls button {
  width: 44px;
  display: grid;
  place-items: center;
}
.controls .close:hover {
  background: #b91c1c;
  color: white;
}
svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
[popovertarget="titlebar-file"] {
  anchor-name: --file-trigger;
}
#titlebar-file {
  position-anchor: --file-trigger;
}
[popovertarget="titlebar-view"] {
  anchor-name: --view-trigger;
}
#titlebar-view {
  position-anchor: --view-trigger;
}
[popover] {
  inset: auto;
  top: anchor(bottom);
  left: anchor(left);
  margin: 0;
  padding: 4px 0;
  min-width: 12rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  color: inherit;
  box-shadow: 0 4px 12px #0004;
}
[popover] > * {
  display: block;
  box-sizing: border-box;
  width: 100%;
  padding: 6px 12px;
  text-align: start;
  text-decoration: none;
}
@media (max-width: 400px) {
  .caption {
    display: none;
  }
}
</style>
