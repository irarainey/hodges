<script setup lang="ts">
import { type DesktopBridge, displayName } from "@workspace/core/contracts";
import { ref } from "vue";

const props = defineProps<{
  caption: string;
  showMenus: boolean;
  controlWindow: (
    ...args: Parameters<DesktopBridge["controlWindow"]>
  ) => Promise<void>;
}>();
const emit = defineEmits<{ preferences: []; about: [] }>();
const fileMenu = ref<HTMLElement>();
const helpMenu = ref<HTMLElement>();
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
</script>

<template>
  <header class="titlebar">
    <img
      src="/favicon-32x32.png"
      alt=""
      width="16"
      height="16"
      draggable="false"
    >
    <nav v-if="showMenus" aria-label="Application">
      <button
        type="button"
        popovertarget="titlebar-file"
        @pointerenter="switchOpenMenu"
      >
        File
      </button>
      <div ref="fileMenu" id="titlebar-file" popover>
        <button type="button" @click="fileMenu?.hidePopover(); emit('preferences')">
          Preferences…
        </button>
        <hr>
        <button type="button" @click="act('quit')">Exit</button>
      </div>
      <button
        type="button"
        popovertarget="titlebar-help"
        @pointerenter="switchOpenMenu"
      >
        Help
      </button>
      <div ref="helpMenu" id="titlebar-help" popover>
        <button type="button" @click="helpMenu?.hidePopover(); emit('about')">About {{ displayName }}…</button>
      </div>
    </nav>
    <span class="caption" :title="caption">{{ caption }}</span>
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
  flex-shrink: 0;
  height: 100%;
}
.controls {
  color: var(--muted-foreground);
}
button {
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  padding-inline: 12px;
  cursor: default;
}
button:hover,
button:focus-visible {
  background: var(--accent);
}
button:focus-visible {
  outline-offset: -2px;
}
.caption {
  flex: 1;
  min-width: 0;
  margin-inline: 8px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
  font-weight: 500;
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
[popovertarget="titlebar-help"] {
  anchor-name: --help-trigger;
}
#titlebar-help {
  position-anchor: --help-trigger;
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
[popover] > button {
  display: block;
  box-sizing: border-box;
  width: 100%;
  padding: 6px 12px;
  text-align: start;
  text-decoration: none;
}
[popover] hr {
  margin: 4px 0;
  border-color: var(--border);
}
</style>
