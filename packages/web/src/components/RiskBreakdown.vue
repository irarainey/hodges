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
    <p class="muted text-xs">{{ titles[scorecardProfile(scores)] }} scorecard · Expand an area to check its reasoning against the diff. Only scored areas count. A score of 3 or 4 is never averaged down.</p>
    <div class="grid items-start gap-2 py-1 @sm:grid-cols-2 @2xl:grid-cols-3">
      <details v-for="{ key, label, weight, score, reason } in areas" :key="key" class="risk-tile group" :data-score="score">
        <summary>
          <span class="flex items-center justify-between gap-2 font-semibold">
            {{ label }}
            <ChevronDown aria-hidden="true" class="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
          </span>
          <span class="flex items-center gap-2">
            <span v-if="score !== null" aria-hidden="true" class="grid flex-1 grid-cols-4 gap-1">
              <span v-for="step in 4" :key="step" class="risk-segment" :class="{ filled: step <= score }" />
            </span>
            <span class="text-xs tabular-nums"><template v-if="score === 0">OK · </template>{{ score === null ? "Not scored" : `${score}/4` }}</span>
          </span>
        </summary>
        <p>{{ reason }}</p>
        <p class="muted text-xs">Weight: {{ weight }}% when all areas are scored.</p>
      </details>
    </div>
  </div>
</template>
