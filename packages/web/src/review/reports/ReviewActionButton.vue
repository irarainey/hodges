<script setup lang="ts">
import { RefreshCw } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@/components/ui/button";

const props = defineProps<{ busy?: boolean; firstReview?: boolean; idleLabel?: string; subject: string }>();
const label = computed(() => props.busy ? "Cancel review" : props.idleLabel ?? (props.firstReview ? "Review" : "Review again"));
const name = computed(() => `${label.value}: ${props.subject}`);
</script>

<template>
  <Button type="button" size="xs" :variant="busy ? 'outline' : 'quiet'" :aria-label="name" :title="name">
    <RefreshCw v-if="!busy" aria-hidden="true" />{{ label }}
  </Button>
</template>
