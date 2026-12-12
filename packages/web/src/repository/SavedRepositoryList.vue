<script setup lang="ts">
import { ArrowDown, ArrowUp, GripVertical } from "@lucide/vue";
import { parseRepository } from "@workspace/core/repositories";
import { computed, ref } from "vue";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "../workspace/workspace";
import RemoveRepositoryButton from "./RemoveRepositoryButton.vue";
import RepositoryLabel from "./RepositoryLabel.vue";

const props = defineProps<{ disabled: boolean; usesGitHubSignIn: (url: string) => boolean }>();
const emit = defineEmits<{
  connect: [url: string, method: "github" | "token"];
  removed: [label: string];
  move: [url: string, target: string];
}>();
const workspace = useWorkspace();
const rows = computed(() => {
  const connected = new Set(workspace.connectedRepositories);
  return workspace.repositories.map(url => ({ url, label: parseRepository(url).label, connected: connected.has(url) }));
});
const dragging = ref("");
const over = ref("");
const fromIndex = computed(() => workspace.repositories.indexOf(dragging.value));

function startDrag(event: DragEvent, url: string) {
  if (!(event.target instanceof HTMLElement) || !event.target.draggable) return;
  if (props.disabled || !event.dataTransfer) return event.preventDefault();
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-hodges-repository-order", "move");
  dragging.value = url;
}
function dragOver(event: DragEvent, url: string) {
  if (props.disabled || !dragging.value || !event.dataTransfer) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  over.value = url;
}
function endDrag() {
  dragging.value = "";
  over.value = "";
}
function drop(event: DragEvent, target: string) {
  const url = dragging.value;
  if (!url) return;
  event.preventDefault();
  endDrag();
  if (!props.disabled && url !== target) emit("move", url, target);
}
</script>

<template>
  <h2 id="saved-repositories-heading" class="subheading">Saved repositories</h2>
  <p v-if="rows.length > 1" class="text-sm text-muted-foreground">
    Drag a repository or use the arrows to change its position in the workspace picker.
  </p>
  <p v-if="rows.length > 1 && rows.some(row => !row.connected && usesGitHubSignIn(row.url))" class="text-sm text-muted-foreground">
    Connect with GitHub also checks disconnected repositories saved under the same GitHub owner.
  </p>
  <ul class="saved-list" aria-labelledby="saved-repositories-heading">
    <li v-for="({ url, label, connected }, index) in rows" :key="url"
      :class="{ 'drop-above': over === url && index < fromIndex, 'drop-below': over === url && index > fromIndex }"
      @dragstart="startDrag($event, url)" @dragend="endDrag" @dragover="dragOver($event, url)"
      @dragleave="over === url && (over = '')" @drop="drop($event, url)">
      <span class="flex min-w-0 items-center gap-1" :class="{ 'cursor-grab': rows.length > 1 && !disabled }"
        :draggable="rows.length > 1 && !disabled">
        <GripVertical v-if="rows.length > 1" aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
        <RepositoryLabel :url="url" />
      </span>
      <span class="whitespace-nowrap text-xs" :class="connected ? 'positive' : 'text-muted-foreground'">{{ connected ? "Connected" : "Not connected" }}</span>
      <div class="saved-repo-actions">
        <template v-if="rows.length > 1">
          <Button type="button" size="icon-xs" variant="ghost" :aria-label="`Move ${label} up`" title="Move up"
            :disabled="disabled || index === 0" @click="emit('move', url, rows[index - 1].url)"><ArrowUp /></Button>
          <Button type="button" size="icon-xs" variant="ghost" :aria-label="`Move ${label} down`" title="Move down"
            :disabled="disabled || index === rows.length - 1" @click="emit('move', url, rows[index + 1].url)"><ArrowDown /></Button>
        </template>
        <Button v-if="!connected && usesGitHubSignIn(url)" type="button" size="xs" variant="outline" :disabled="disabled" @click="emit('connect', url, 'github')">Connect with GitHub</Button>
        <Button type="button" size="xs" variant="outline" :disabled="disabled" @click="emit('connect', url, 'token')">{{ connected ? "Update" : "Enter token" }}</Button>
      </div>
      <RemoveRepositoryButton :url="url" compact :disabled="disabled" @removed="emit('removed', $event)" />
    </li>
  </ul>
</template>
