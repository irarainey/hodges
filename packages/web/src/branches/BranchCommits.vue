<script setup lang="ts">
import type { BranchComparison } from "@workspace/core/contracts";
import { ref } from "vue";
import CommitRow from "../review/commits/CommitRow.vue";

defineProps<{ comparison: BranchComparison; repository: string }>();
const selected = ref<string>();
</script>

<template>
  <p v-if="comparison.commits.truncated" class="notice">Only part of the branch commit list is shown.</p>
  <ul v-if="comparison.commits.items.length" class="change-list" aria-label="Branch commits">
    <CommitRow v-for="{ id, message, committedAt } in comparison.commits.items" :key="id" v-model:selected="selected"
      :repository="repository" :id="id" :message="message" :committed-at="committedAt" :head="id === comparison.head" />
  </ul>
  <p v-else>No branch commits.</p>
</template>
