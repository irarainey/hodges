<script setup lang="ts">
import { RefreshCw, X } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@/components/ui/button";

const props = defineProps<{ busy?: boolean; firstReview?: boolean; idleLabel?: string; subject: string }>();
const label = computed(() => props.busy ? "Cancel review" : props.idleLabel ?? (props.firstReview ? "Review" : "Review again"));
const name = computed(() => `${label.value}: ${props.subject}`);
</script>

<template>
  <Button type="button" size="xs" variant="quiet" :aria-label="name" :title="name">
    <X v-if="busy" aria-hidden="true" /><RefreshCw v-else aria-hidden="true" />{{ label }}
  </Button>
</template>
