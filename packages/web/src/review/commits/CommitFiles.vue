<script setup lang="ts">
import { LoaderCircle } from "@lucide/vue";
import type { CommitFileList } from "@workspace/core/contracts";
import { computed, onMounted, onScopeDispose, ref, shallowRef } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const props = defineProps<{ files?: CommitFileList; savedCount?: number; load: (signal: AbortSignal) => Promise<void> }>();
const count = computed(() => props.files?.paths.length ?? props.savedCount);
const error = ref("");
const request = shallowRef<AbortController>();

function cancel() {
  request.value?.abort();
  request.value = undefined;
}
onScopeDispose(cancel);

async function loadFiles() {
  if (request.value || props.files) return;
  const job = new AbortController();
  request.value = job;
  error.value = "";
  try {
    await props.load(job.signal);
  } catch (cause) {
    if (!job.signal.aborted) error.value = cause instanceof Error ? cause.message : "Could not load the commit file list.";
  } finally {
    if (request.value === job) request.value = undefined;
  }
}
onMounted(() => {
  if (count.value === undefined) void loadFiles();
});
function toggle(event: Event) {
  if (!(event.currentTarget instanceof HTMLDetailsElement)) return;
  if (event.currentTarget.open) void loadFiles();
  else if (count.value !== undefined) cancel();
}
</script>

<template>
  <details class="overflow-clip rounded-md border border-border text-sm" @toggle="toggle">
    <summary class="bg-muted/40 px-3 py-2 font-medium hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
      <span class="inline-flex items-center gap-1">
        Files in this commit
        <template v-if="request">
          <LoaderCircle aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" />
          <span v-if="count === undefined" role="status" class="sr-only">Loading file count…</span>
        </template>
        <Badge v-if="count !== undefined" as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">
          {{ count }}<span class="sr-only"> {{ count === 1 ? "file listed" : "files listed" }}</span>
        </Badge>
        <span v-else-if="error" class="muted text-xs">File count unavailable</span>
      </span>
    </summary>
    <div class="min-w-0 border-t border-border bg-background text-xs">
      <template v-if="files">
        <ul v-if="files.paths.length">
          <li v-for="path in files.paths" :key="path" class="px-3 py-1 even:bg-(--panel)"><code class="wrap-anywhere">{{ path }}</code></li>
        </ul>
        <p v-else class="muted px-3 py-2">No files reported for this commit.</p>
        <p v-if="files.mayBeIncomplete" class="muted px-3 py-2">The provider may omit files from large commits.</p>
      </template>
      <p v-else-if="error" role="alert" class="notice px-3 py-2">{{ error }} <Button type="button" size="xs" variant="outline" @click="loadFiles">Retry</Button></p>
      <p v-else-if="request" role="status" class="muted px-3 py-2">Loading file list…</p>
    </div>
  </details>
</template>
