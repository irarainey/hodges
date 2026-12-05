<script setup lang="ts">
import { type FileBreakdown, findingKindLabels } from "@workspace/core/contracts";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import RiskPill from "../reports/RiskPill.vue";

const props = defineProps<{ counts: FileBreakdown & { eligible: number; reviewed: number }; truncated: boolean }>();
const notes = computed(() => Object.values(props.counts.byKind).reduce((a, b) => a + b, 0));
const issueColours = {
  failure: "[--pill-accent:var(--color-orange-500)]",
  incorrect: "[--pill-accent:var(--color-indigo-500)]",
  loss: "[--pill-accent:var(--color-rose-500)]",
  access: "[--pill-accent:var(--color-purple-500)]",
  compatibility: "[--pill-accent:var(--color-sky-500)]",
  resources: "[--pill-accent:var(--color-teal-500)]",
  guidance: "[--pill-accent:var(--color-amber-500)]",
} satisfies Record<keyof typeof findingKindLabels, string>;
</script>

<template>
  <section class="grid gap-2 py-1 text-xs @sm:grid-cols-2" aria-label="Review summary">
    <div>
      <div class="flex flex-wrap items-center gap-1 pb-2">
        <h3 class="mb-0! font-semibold">Files by risk rating</h3>
        <Badge as="span" variant="secondary" class="summary-pill whitespace-normal tabular-nums"
          :class="{ '[--pill-accent:var(--color-sky-500)]': counts.eligible > 0 }">
          <template v-if="counts.eligible">{{ counts.reviewed }} of {{ counts.eligible }} eligible {{ counts.eligible === 1 ? "file" : "files" }} reviewed</template>
          <template v-else>No eligible files listed</template>
        </Badge>
      </div>
      <ul class="flex flex-wrap gap-1 pt-1">
        <li v-for="(n, level) in counts.risk" :key="level"><RiskPill :level="level" :count="n" /></li>
      </ul>
      <p v-if="!counts.reviewed" class="muted mt-1">No files reviewed.</p>
    </div>
    <div>
      <div class="flex flex-wrap items-center gap-1 pb-2">
        <h3 class="mb-0! font-semibold">Hodges review notes</h3>
        <Badge v-if="counts.reviewed" as="span" variant="secondary" class="summary-pill tabular-nums"
          :class="{ '[--pill-accent:var(--color-amber-500)]': notes > 0 }">
          {{ notes }} {{ notes === 1 ? "note" : "notes" }}
        </Badge>
      </div>
      <ul v-if="notes" class="flex flex-wrap gap-1 pt-1">
        <Badge v-for="(n, kind) in counts.byKind" :key="kind" as="li" variant="secondary"
          class="summary-pill max-w-full whitespace-normal" :class="issueColours[kind]">
          {{ findingKindLabels[kind] }} <span class="tabular-nums">{{ n }}</span>
        </Badge>
      </ul>
      <p v-else class="muted">{{ counts.reviewed ? "No review notes in the reviewed files." : "No file reviews to count yet." }}</p>
    </div>
    <p v-if="truncated" class="muted col-span-full">The provider returned an incomplete file list.</p>
  </section>
</template>
