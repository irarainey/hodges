<script setup lang="ts">
import { ChevronDown, RefreshCw } from "@lucide/vue";
import type { PullReport } from "@workspace/core/contracts";
import { computed, ref } from "vue";
import { Button } from "@/components/ui/button";
import MarkdownText from "./MarkdownText";
import ReviewProgress from "./ReviewProgress.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ file?: boolean; report?: PullReport; busy?: boolean; waiting?: boolean; error?: string }>();
defineEmits<{ summarise: []; cancel: [] }>();
const expanded = ref(true);
const refreshLabel = computed(() => props.file ? "Regenerate file review" : "Regenerate PR review");
</script>

<template>
  <section class="hodges-report" :class="{ 'file-report': file }" :aria-label="file ? 'Hodges file overview' : 'Hodges PR assessment'">
    <div class="report-bar">
      <strong class="warden-label"><img src="/favicon-32x32.png" width="22" height="22" alt=""> Hodges says…</strong>
      <template v-if="report">
        <RiskPill :level="report.level" />
        <Button variant="ghost" size="sm" :aria-expanded="expanded" @click="expanded = !expanded">
          {{ expanded ? "Hide" : "Show" }} summary <ChevronDown />
        </Button>
      </template>
      <template v-if="busy">
        <ReviewProgress :queued="waiting" />
        <Button size="sm" variant="ghost" @click="$emit('cancel')">Cancel</Button>
      </template>
      <Button v-else-if="report" size="icon-sm" variant="ghost" class="summary-action" :aria-label="refreshLabel" :title="refreshLabel" @click="$emit('summarise')">
        <RefreshCw />
      </Button>
      <Button v-else size="sm" variant="outline" class="summary-action" @click="$emit('summarise')">
        {{ error ? "Retry summary" : file ? "Summarise file" : "Summarise PR" }}
      </Button>
    </div>
    <div v-if="report && expanded" class="report-body">
      <MarkdownText :text="report.summary" reflow />
      <div>
        <strong>Why this rating</strong>
        <MarkdownText :text="report.rationale" reflow />
      </div>
      <small>{{ file ? "Based only on this file’s preview." : "Preliminary assessment of PR metadata, not the code diff." }}</small>
    </div>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </section>
</template>
