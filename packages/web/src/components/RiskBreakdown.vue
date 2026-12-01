<script setup lang="ts">
import { ChevronDown } from "@lucide/vue";
import { type RiskScores, scorecardAreas, scorecardProfile } from "@workspace/core/risk";
import { computed } from "vue";

const props = defineProps<{ scores: RiskScores }>();
const areas = computed(() => scorecardAreas(props.scores));
const titles = { code: "Code", document: "Documentation", configuration: "Configuration", mixed: "Combined change" };
</script>

<template>
  <div class="@container">
    <p class="muted py-1 text-xs">{{ titles[scorecardProfile(scores)] }} scorecard · Expand an area to check its reasoning against the diff. Only scored areas count. A score of 3 or 4 is never averaged down.</p>
    <div class="grid auto-cols-fr grid-flow-col items-start gap-1 py-1">
      <details v-for="{ key, label, weight, score, reason } in areas" :key="key" class="risk-tile group" :data-score="score">
        <summary>
          <span class="font-semibold">{{ label }}</span>
          <span class="flex items-center gap-1">
            <span v-if="score !== null" aria-hidden="true" class="hidden flex-1 grid-cols-4 gap-0.5 @sm:grid">
              <span v-for="step in 4" :key="step" class="risk-segment" :class="{ filled: step <= score }" />
            </span>
            <span class="text-xs tabular-nums"><template v-if="score === 0">OK · </template>{{ score === null ? "Not scored" : `${score}/4` }}</span>
            <ChevronDown aria-hidden="true" class="ml-auto size-3 shrink-0 text-muted-foreground group-open:rotate-180" />
          </span>
        </summary>
        <p>{{ reason }}</p>
        <p class="muted text-xs">Weight: {{ weight }}% when all areas are scored.</p>
      </details>
    </div>
  </div>
</template>
