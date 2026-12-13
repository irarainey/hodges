<script lang="ts">
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
</script>

<script setup lang="ts">
import { ChevronRight } from "@lucide/vue";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import MarkdownText from "../../content/MarkdownText";
import CommitPill from "../../repository/CommitPill.vue";

const props = defineProps<{ repository: string; id: string; message: string; committedAt?: number; head?: boolean }>();
const selected = defineModel<string>("selected");
const subject = computed(() => props.message.trimStart().split(/\r?\n/, 1)[0] || "No commit message");
</script>

<template>
  <li>
    <div class="change-toggle @max-[32rem]:flex-wrap" :class="{ 'is-open': selected === id }">
      <button type="button" class="file-disclosure mt-0.5 self-start" :aria-expanded="selected === id" :aria-label="`Details for ${subject}`"
        @click="selected = selected === id ? undefined : id">
        <ChevronRight class="disclosure-chevron" aria-hidden="true" />
      </button>
      <div class="min-w-0 flex-1">
        <div class="truncate text-sm font-medium" :title="subject">{{ subject }}</div>
        <div class="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <CommitPill :repository="repository" :commit="id" />
          <Badge v-if="head" as="span" variant="outline" title="Current head">HEAD</Badge>
          <time v-if="committedAt !== undefined" class="inline-flex items-center gap-1.5 tabular-nums" :datetime="new Date(committedAt).toISOString()">
            <span aria-hidden="true">&middot;</span>{{ dateTime.format(committedAt) }}
          </time>
        </div>
      </div>
      <div v-if="$slots.actions" class="flex max-w-1/2 items-center justify-end gap-1 self-start @max-[32rem]:max-w-full @max-[32rem]:basis-full">
        <slot name="actions" />
      </div>
    </div>
    <section v-if="selected === id" class="grid min-w-0 gap-2 p-3 wrap-anywhere" :aria-label="`Details for commit ${id.slice(0, 8)}`">
      <slot name="report" />
      <MarkdownText v-if="message.trim()" :text="message" reflow="all" />
      <slot />
    </section>
  </li>
</template>
