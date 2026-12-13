<script setup lang="ts">
import { ArrowLeft, FileDiff, GitCommitHorizontal, Layers, RefreshCw } from "@lucide/vue";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import MarkdownText from "../content/MarkdownText";
import RepositoryLink from "../repository/RepositoryLink.vue";
import RiskBreakdown from "../review/reports/RiskBreakdown.vue";
import RiskPill from "../review/reports/RiskPill.vue";
import BranchFiles from "./BranchFiles.vue";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace; narrow: boolean }>();
defineEmits<{ back: [] }>();
const { repository, selected, comparison, review, reading, reviewing, error, notice, refresh, runReview, cancel } = props.controller;
const tab = ref("overview");
</script>

<template>
  <Button v-if="narrow" type="button" size="sm" variant="ghost" @click="$emit('back')"><ArrowLeft /> Repository list</Button>
  <header class="space-y-1">
    <p class="text-xs text-muted-foreground">Branch comparison</p>
    <h2 class="wrap-anywhere text-xl font-semibold">{{ selected }}</h2>
    <p v-if="comparison" class="text-sm">
      Compared with <code>{{ comparison.defaultBranch }}</code> at
      <RepositoryLink :repository="repository" :reference="comparison.base" /> · Branch head
      <RepositoryLink :repository="repository" :reference="comparison.head" /> · Common ancestor
      <RepositoryLink :repository="repository" :reference="comparison.mergeBase" />
    </p>
    <div class="flex flex-wrap items-center gap-2 py-2">
      <Button v-if="comparison?.files.items.length && !reviewing" type="button" size="sm" @click="runReview">
        {{ review ? "Review again" : "Review branch" }}
      </Button>
      <Button v-if="reading || reviewing" type="button" size="sm" variant="outline" @click="cancel">
        {{ reading ? "Cancel loading" : "Cancel review" }}
      </Button>
      <Button v-else type="button" size="sm" variant="outline" @click="refresh"><RefreshCw /> Refresh comparison</Button>
      <span v-if="reading || reviewing" role="status" class="text-sm text-muted-foreground">{{ reading ? "Loading comparison…" : "Reviewing branch…" }}</span>
    </div>
  </header>
  <p v-if="error" role="alert" class="notice">{{ error }}</p>
  <p v-if="notice" role="status" class="notice">{{ notice }}</p>
  <Tabs v-if="comparison" v-model="tab" class="review-tabs">
    <TabsList aria-label="Branch sections">
      <TabsTrigger value="overview"><Layers /> Overview</TabsTrigger>
      <TabsTrigger value="files"><FileDiff /> Files ({{ comparison.files.items.length }}{{ comparison.files.truncated ? "+" : "" }})</TabsTrigger>
      <TabsTrigger value="commits"><GitCommitHorizontal /> Commits ({{ comparison.commits.items.length }}{{ comparison.commits.truncated ? "+" : "" }})</TabsTrigger>
    </TabsList>
    <TabsContent value="overview" class="section-body space-y-2">
      <template v-if="review">
        <h3 class="flex items-center gap-2 font-semibold">Branch review <RiskPill :level="review.overview.level" /></h3>
        <MarkdownText :text="review.overview.summary" reflow />
        <p class="text-sm text-muted-foreground">Reviewed {{ review.files.length }} of {{ comparison.files.items.length }} listed files. See Files for the individual reviews and diffs.</p>
        <details><summary>Risk by area</summary><RiskBreakdown :scores="review.overview.scores" /></details>
      </template>
      <p v-else-if="!comparison.files.items.length">No file changes compared with the common ancestor of <code>{{ comparison.defaultBranch }}</code>.</p>
      <p v-else>Explore the changes in Files and Commits, or review this branch to get an overview.</p>
      <p v-if="comparison.files.truncated || comparison.commits.truncated" class="notice">GitHub returned an incomplete comparison. Only the available changes are shown.</p>
    </TabsContent>
    <TabsContent value="files" class="section-body"><BranchFiles :files="comparison.files" :review="review" /></TabsContent>
    <TabsContent value="commits" class="section-body">
      <p v-if="comparison.commits.truncated" class="notice">GitHub returned an incomplete commit list.</p>
      <ul v-if="comparison.commits.items.length" class="divide-y divide-border" aria-label="Branch commits">
        <li v-for="commit in comparison.commits.items" :key="commit.id" class="space-y-1 py-2">
          <RepositoryLink :repository="repository" :reference="commit.id" />
          <p class="whitespace-pre-wrap text-sm">{{ commit.message }}</p>
        </li>
      </ul>
      <p v-else>No branch commits.</p>
    </TabsContent>
  </Tabs>
</template>
