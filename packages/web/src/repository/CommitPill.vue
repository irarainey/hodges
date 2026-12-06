<script setup lang="ts">
import { Badge } from "@/components/ui/badge";
import RepositoryLink from "./RepositoryLink.vue";

defineProps<{ repository: string; commit: string }>();
</script>

<template>
  <Badge as-child variant="outline" class="relative border-input px-1.5 py-0 text-[0.6875rem] font-normal text-muted-foreground no-underline hover:text-primary hover:underline">
    <RepositoryLink :repository="repository" :reference="commit" />
  </Badge>
</template>
