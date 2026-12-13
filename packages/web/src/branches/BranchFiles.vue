<script setup lang="ts">
import { type BranchComparison, type BranchReview, findingKindLabels } from "@workspace/core/contracts";
import { computed, ref } from "vue";
import MarkdownText from "../content/MarkdownText";
import RiskPill from "../review/reports/RiskPill.vue";

const props = defineProps<{ files: BranchComparison["files"]; review?: BranchReview }>();
const path = ref(props.files.items[0]?.path);
const file = computed(() => props.files.items.find((item) => item.path === path.value));
const report = computed(() => props.review?.files.find((item) => item.path === path.value)?.report);
</script>

<template>
  <p v-if="files.truncated" class="notice">GitHub returned an incomplete file list.</p>
  <template v-if="files.items.length">
    <label class="block text-sm font-medium" for="branch-file">Changed file</label>
    <select id="branch-file" v-model="path" class="my-1 max-w-full rounded border border-input bg-background px-2 py-1">
      <option v-for="item in files.items" :key="item.path" :value="item.path">{{ item.path }}</option>
    </select>
    <article v-if="file" class="mt-3 space-y-2" :aria-label="file.path">
      <h3 class="wrap-anywhere font-semibold">{{ file.path }}</h3>
      <p class="text-sm">{{ file.status }}<template v-if="file.previousPath"> · Previously <code>{{ file.previousPath }}</code></template></p>
      <template v-if="report">
        <h4 class="flex items-center gap-2 font-semibold">File review <RiskPill :level="report.level" /></h4>
        <MarkdownText :text="report.summary" reflow />
        <ul v-if="report.findings.length" class="list-disc space-y-1 pl-5 text-sm" aria-label="Hodges review notes">
          <li v-for="(finding, index) in report.findings" :key="index">
            {{ findingKindLabels[finding.kind] }} · {{ finding.side === "before" ? "Original" : "Updated" }}
            lines {{ finding.startLine }}–{{ finding.endLine }}: {{ finding.comment }}
          </li>
        </ul>
      </template>
      <p v-else-if="review" class="text-sm text-muted-foreground">No review was returned for this file.</p>
      <p v-if="file.partial" class="notice">Only part of this diff was available.</p>
      <pre v-if="file.patch" class="workspace-scroll max-h-[60vh] rounded border border-border bg-muted p-3 text-xs"><code>{{ file.patch }}</code></pre>
      <p v-else class="text-sm text-muted-foreground">No patch was available for this file.</p>
    </article>
  </template>
  <p v-else>No changed files.</p>
</template>
