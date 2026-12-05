<script setup lang="ts">
import { Check, UserRoundCheck } from "@lucide/vue";
import type { PullFeedback } from "@workspace/core/repositories";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { useRequestTerms } from "../../repository/provider-presentation";

const props = defineProps<{ feedback: PullFeedback; showLabel?: boolean }>();
const minimum = computed(() => props.feedback.minimumApprovals ?? (props.feedback.approvedByMe ? 1 : 0));
const count = computed(() => props.feedback.approvalCount ?? (minimum.value ? `${minimum.value}+` : undefined));
const noun = computed(() => props.feedback.approvalCount === 1 ? "Approval" : "Approvals");
const terms = useRequestTerms();
const label = computed(() => {
  const { approvalCount, approvedByMe } = props.feedback;
  const total = approvalCount !== undefined ? `${approvalCount} ${noun.value}`
    : `At least ${minimum.value} ${minimum.value === 1 ? "approval" : "approvals"}`;
  const personal = approvedByMe === true ? `You have approved this ${terms.short}.`
    : approvedByMe === false ? `You have not approved this ${terms.short}.` : "Your approval could not be confirmed.";
  return `${total} · ${personal}`;
});
</script>

<template>
  <Badge v-if="count" as="span" variant="secondary" class="gap-1 bg-emerald-100 px-1 text-emerald-950 tabular-nums dark:bg-emerald-900 dark:text-emerald-100" :title="label">
    <Check aria-hidden="true" class="size-3" />
    <span aria-hidden="true">{{ showLabel ? `${count} ${noun}` : count }}</span>
    <span v-if="feedback.approvedByMe" aria-hidden="true" class="inline-flex items-center gap-1 border-l border-current/30 pl-1">
      <UserRoundCheck class="size-3" /><template v-if="showLabel">You</template>
    </span>
    <span class="sr-only">{{ label }}</span>
  </Badge>
</template>
