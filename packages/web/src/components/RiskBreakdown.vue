<script setup lang="ts">
import { ChevronDown } from "@lucide/vue";
import { type RiskScores, riskAreaLabels } from "@workspace/core/risk";

defineProps<{ scores: RiskScores }>();
</script>

<template>
  <div class="@container">
    <div class="grid items-start gap-2 py-1 @sm:grid-cols-2 @2xl:grid-cols-3">
      <details v-for="(label, area) in riskAreaLabels" :key="area" class="risk-tile group" :data-score="scores[area].score">
        <summary>
          <span class="flex items-center justify-between gap-2 font-semibold">
            {{ label }}
            <ChevronDown aria-hidden="true" class="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
          </span>
          <span class="flex items-center gap-2">
            <span v-if="scores[area].score !== null" aria-hidden="true" class="grid flex-1 grid-cols-4 gap-1">
              <span v-for="step in 4" :key="step" class="risk-segment" :class="{ filled: step <= (scores[area].score ?? 0) }" />
            </span>
            <span class="text-xs tabular-nums"><template v-if="scores[area].score === 0">OK · </template>{{ scores[area].score === null ? "Not scored" : `${scores[area].score}/4` }}</span>
          </span>
        </summary>
        <p>{{ scores[area].reason }}</p>
      </details>
    </div>
  </div>
</template>
