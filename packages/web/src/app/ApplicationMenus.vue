<script setup lang="ts">
import { Check, ChevronRight, ExternalLink } from "@lucide/vue";
import { useEventListener } from "@vueuse/core";
import { displayName, userGuideUrl } from "@workspace/core/contracts";
import { ref } from "vue";
import { useRouter } from "vue-router";
import { useSidebarLists } from "../workspace/sidebar-lists";
import { useWorkspace } from "../workspace/workspace";
import { useUiZoom } from "./ui-zoom";

const props = defineProps<{ desktop?: boolean; inWorkspace: boolean }>();
const emit = defineEmits<{ preferences: []; about: []; quit: [] }>();
const workspace = useWorkspace();
const lists = useSidebarLists();
const router = useRouter();
const zoom = useUiZoom();
const helpMenu = ref<HTMLElement>();
const panelsMenu = ref<HTMLElement>();
const panelsTrigger = ref<HTMLButtonElement>();
const panelKeys = ["branches", "requests"] as const;

function openPanels(focus = false) {
  if (!workspace.queueVisible || !panelsMenu.value) return;
  panelsMenu.value.showPopover();
  if (focus) panelsMenu.value.querySelector("button")?.focus();
}

function leavePanelPicker(event: FocusEvent) {
  if (event.currentTarget instanceof HTMLElement && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))
    panelsMenu.value?.hidePopover();
}

function navigatePanels(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLButtonElement)) return;
  const items = Array.from(panelsMenu.value?.querySelectorAll("button") ?? []);
  const index = items.indexOf(event.target);
  if (event.key === "ArrowLeft" || event.key === "Escape") {
    panelsMenu.value?.hidePopover();
    panelsTrigger.value?.focus();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  } else if (event.key === "Home") items[0]?.focus();
  else if (event.key === "End") items.at(-1)?.focus();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

function openDocumentation() {
  helpMenu.value?.hidePopover();
}

useEventListener(window, "keydown", (event) => {
  if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (!(key === "p" && (props.desktop || props.inWorkspace)) && !(key === "e" && props.desktop)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  if (key === "e") emit("quit");
  else if (props.inWorkspace && !document.querySelector("dialog[open]")) emit("preferences");
}, { capture: true });

function switchOpenMenu(event: PointerEvent) {
  const button = event.currentTarget;
  if (
    event.pointerType === "mouse" &&
    button instanceof HTMLButtonElement &&
    button.parentElement?.querySelector(":popover-open") &&
    !button.popoverTargetElement?.matches(":popover-open")
  ) button.click();
}
</script>

<template>
  <div class="application-menus" :class="{ 'browser-menus': !desktop }">
    <template v-if="desktop">
      <button type="button" popovertarget="titlebar-file" @pointerenter="switchOpenMenu">File</button>
      <div id="titlebar-file" popover>
        <button type="button" popovertarget="titlebar-file" popovertargetaction="hide" aria-keyshortcuts="Control+P" :disabled="!inWorkspace" @click="emit('preferences')">Preferences… <span class="shortcut"><kbd>Ctrl</kbd> + <kbd>P</kbd></span></button>
        <hr>
        <button type="button" popovertarget="titlebar-file" popovertargetaction="hide" aria-keyshortcuts="Control+E" @click="emit('quit')">Exit <span class="shortcut"><kbd>Ctrl</kbd> + <kbd>E</kbd></span></button>
      </div>
    </template>
    <button type="button" popovertarget="application-view" @pointerenter="switchOpenMenu">View</button>
    <div id="application-view" popover>
      <button v-if="inWorkspace" type="button" popovertarget="application-view" popovertargetaction="hide"
        @click="router.push({ path: '/setup', query: { step: 'repositories' } })">Manage repositories</button>
      <button v-if="inWorkspace" type="button" popovertarget="application-view" popovertargetaction="hide" aria-controls="review-queue"
        :aria-expanded="workspace.queueVisible" @click="workspace.queueVisible = !workspace.queueVisible">{{ workspace.queueVisible ? "Hide" : "Show" }} sidebar</button>
      <div v-if="inWorkspace" class="panel-picker" @focusout="leavePanelPicker"
        @pointerleave="event => { if (event.pointerType === 'mouse') panelsMenu?.hidePopover(); }">
        <button ref="panelsTrigger" id="panels-trigger" type="button" aria-haspopup="menu" popovertarget="application-panels" popovertargetaction="show"
          :disabled="!workspace.queueVisible" @pointerenter="event => { if (event.pointerType === 'mouse') openPanels(); }"
          @click="openPanels(true)" @keydown.right.prevent="openPanels(true)">Panels <ChevronRight :size="14" aria-hidden="true" /></button>
        <div v-if="workspace.queueVisible" ref="panelsMenu" id="application-panels" popover role="menu" aria-labelledby="panels-trigger" @keydown="navigatePanels">
          <button v-for="panel in panelKeys" :key="panel" type="button" role="menuitemcheckbox" :aria-checked="lists.visible[panel]"
            :aria-controls="panel === 'branches' ? 'followed-branches' : 'open-pulls'" @click="lists.toggle(panel)">
            <Check :size="14" aria-hidden="true" :class="{ invisible: !lists.visible[panel] }" />
            {{ panel === "branches" ? "Branches" : `${workspace.terms.title}s` }}
          </button>
        </div>
      </div>
      <hr v-if="inWorkspace">
      <button type="button" popovertarget="application-view" popovertargetaction="hide" :disabled="!zoom.canZoomIn" @click="zoom.zoomIn">Zoom in <span class="shortcut"><kbd>Ctrl</kbd> + <kbd>+</kbd></span></button>
      <button type="button" popovertarget="application-view" popovertargetaction="hide" :disabled="!zoom.canZoomOut" @click="zoom.zoomOut">Zoom out <span class="shortcut"><kbd>Ctrl</kbd> + <kbd>-</kbd></span></button>
      <button type="button" popovertarget="application-view" popovertargetaction="hide" :disabled="zoom.percent === 100" @click="zoom.reset">Reset zoom <span class="shortcut"><kbd>Ctrl</kbd> + <kbd>0</kbd></span></button>
    </div>
    <button type="button" popovertarget="titlebar-help" @pointerenter="switchOpenMenu">Help</button>
    <div id="titlebar-help" ref="helpMenu" popover>
      <a :href="userGuideUrl" target="_blank" rel="noopener noreferrer" @click="openDocumentation">
        Documentation<span class="sr-only"> (opens in a new window)</span>
        <ExternalLink :size="14" aria-hidden="true" />
      </a>
      <button v-if="desktop && inWorkspace" type="button" popovertarget="titlebar-help" popovertargetaction="hide" @click="emit('about')">About {{ displayName }}…</button>
    </div>
  </div>
</template>

<style scoped>
.application-menus {
  display: flex;
  align-self: stretch;
}
button, a {
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  padding-inline: 12px;
  text-decoration: none;
}
:is(button:enabled, a):hover, :is(button, a):focus-visible {
  background: var(--accent);
}
button:disabled { opacity: 0.5; }
:is(button, a):focus-visible {
  outline-offset: -2px;
}
.application-menus > [popovertarget="application-view"] { anchor-name: --view-trigger; }
#application-view { position-anchor: --view-trigger; }
.application-menus > [popovertarget="titlebar-file"] { anchor-name: --file-trigger; }
#titlebar-file { position-anchor: --file-trigger; }
.application-menus > [popovertarget="titlebar-help"] { anchor-name: --help-trigger; }
#titlebar-help { position-anchor: --help-trigger; }
[popover] {
  inset: auto;
  top: anchor(bottom);
  left: anchor(left);
  position-try-fallbacks: flip-inline;
  margin: 0;
  padding: 4px 0;
  min-width: 12rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  color: inherit;
  box-shadow: 0 4px 12px #0004;
}
.browser-menus > [popover] {
  left: auto;
  right: anchor(right);
}
[popover] > :is(button, a), .panel-picker > button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  width: 100%;
  padding: 6px 12px;
  text-align: start;
}
#panels-trigger { anchor-name: --panels-trigger; }
.panel-picker:has(:popover-open) > button { background: var(--accent); }
#application-panels {
  position-anchor: --panels-trigger;
  top: anchor(top);
  left: anchor(right);
  position-try-fallbacks: flip-inline, --panels-over-view;
}
@position-try --panels-over-view {
  left: anchor(left);
}
#application-panels > button {
  justify-content: flex-start;
  gap: 0.5rem;
}
.shortcut { color: var(--muted-foreground); font-size: 0.8rem; white-space: nowrap; }
kbd {
  display: inline-block;
  min-width: 1.3em;
  padding-inline: 0.2em;
  border: 1px solid var(--border);
  border-radius: 0.2rem;
  text-align: center;
}
hr {
  margin: 4px 0;
  border-color: var(--border);
}
</style>
