<script setup lang="ts">
import { type DescriptionVerdict, isDescriptionVerdict } from "@workspace/core/contracts";
import type { QueueDescriptionStatus } from "@workspace/core/repositories";
import type { RiskLevel } from "@workspace/core/risk";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { useHintAttribute } from "./hint-attribute";

const hintAttribute = useHintAttribute();
const props = defineProps<{ status: QueueDescriptionStatus | "No description" }>();
const verdicts = {
  Clear: { level: "low", meaning: "The title and description tell you what changed." },
  "Good description": { level: "ok", meaning: "The description tells you what changed and adds useful detail, like why it matters or who it affects." },
  Misleading: { level: "risky", meaning: "The wording leaves out or downplays something important, so you might expect a different change." },
  Incorrect: { level: "dangerous", meaning: "The title or description says something about the main change that the reviewed files show is not true." },
} satisfies Record<DescriptionVerdict, { level: RiskLevel; meaning: string }>;
const verdict = computed(() => isDescriptionVerdict(props.status) ? verdicts[props.status] : undefined);
</script>

<template>
  <Badge as="span" variant="secondary" class="risk-label" :data-level="verdict?.level" v-bind="{ [hintAttribute]: verdict?.meaning }">
    <span class="sr-only">Title and description: </span>{{ status === "Good description" ? "Good" : status }}
  </Badge>
</template>
