<script setup lang="ts">
import { displayName } from "@workspace/core/contracts";
import { useWorkspace } from "../stores/workspace";

defineProps<{ desktop?: boolean }>();
const emit = defineEmits<{ preferences: []; about: []; quit: [] }>();
const workspace = useWorkspace();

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
        <button type="button" popovertarget="titlebar-file" popovertargetaction="hide" @click="emit('preferences')">Preferences…</button>
        <hr>
        <button type="button" popovertarget="titlebar-file" popovertargetaction="hide" @click="emit('quit')">Exit</button>
      </div>
    </template>
    <button type="button" popovertarget="application-view" @pointerenter="switchOpenMenu">View</button>
    <div id="application-view" popover>
      <button type="button" popovertarget="application-view" popovertargetaction="hide" aria-controls="review-queue"
        @click="workspace.queueVisible = !workspace.queueVisible">{{ workspace.queueVisible ? "Hide" : "Show" }} PR panel</button>
    </div>
    <template v-if="desktop">
      <button type="button" popovertarget="titlebar-help" @pointerenter="switchOpenMenu">Help</button>
      <div id="titlebar-help" popover>
        <button type="button" popovertarget="titlebar-help" popovertargetaction="hide" @click="emit('about')">About {{ displayName }}…</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.application-menus {
  display: flex;
  align-self: stretch;
}
button {
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  padding-inline: 12px;
}
button:hover, button:focus-visible {
  background: var(--accent);
}
button:focus-visible {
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
.browser-menus [popover] {
  left: auto;
  right: anchor(right);
}
[popover] > button {
  display: block;
  width: 100%;
  padding: 6px 12px;
  text-align: start;
}
hr {
  margin: 4px 0;
  border-color: var(--border);
}
</style>
