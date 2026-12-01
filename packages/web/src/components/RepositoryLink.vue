<script setup lang="ts">
import { commitUrl, pullRequestUrl } from "@workspace/core/repositories";
import { computed } from "vue";
import { useHintAttribute } from "./hint-attribute";

const hintAttribute = useHintAttribute();
const props = defineProps<{ repository: string; reference: string | number; length?: number }>();
const href = computed(() => typeof props.reference === "number"
  ? pullRequestUrl(props.repository, props.reference)
  : commitUrl(props.repository, props.reference));
const label = computed(() => typeof props.reference === "number" ? `#${props.reference}` : props.reference.slice(0, props.length ?? 8));
const title = computed(() => typeof props.reference === "number" ? `View pull request ${label.value}` : `View commit ${props.reference}`);
</script>

<template>
  <a v-if="href" :href="href" target="_blank" rel="noopener noreferrer" v-bind="{ [hintAttribute]: title }" :aria-label="title"
    class="text-primary underline underline-offset-2" :class="{ 'font-mono': typeof reference === 'string' }">{{ label }}</a>
  <code v-else>{{ label }}</code>
</template>
