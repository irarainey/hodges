<script setup lang="ts">
import { MessageSquare } from "@lucide/vue";
import type { FileComment, PullComment } from "@workspace/core/contracts";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import PullMarkdown from "../content/PullMarkdown.vue";
import { threadComments } from "./comment-threads";

const props = defineProps<{ comments: (FileComment | PullComment)[] }>();
const rows = computed(() => threadComments(props.comments));
</script>

<template>
  <ol v-if="rows.length" class="user-comments" aria-label="User comments">
    <li v-for="{ comment, depth, replyTo } in rows" :key="comment.id" :style="{ '--reply-depth': Math.min(depth, 3) }">
      <article class="user-comment" :aria-label="`User comment by ${comment.author}`">
        <header class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="inline-flex items-center gap-1 rounded-full border border-current px-2 text-xs font-medium text-primary">
            <MessageSquare aria-hidden="true" class="size-3.5" />User comment
          </span>
          <Badge v-if="comment.status" as="span" variant="outline" class="border-current py-0"
            :class="{
              'text-amber-800 dark:text-amber-300': comment.status === 'open',
              'text-emerald-800 dark:text-emerald-300': comment.status === 'resolved',
              'text-muted-foreground': comment.status === 'closed',
            }">
            {{ comment.status === "open" ? "Open" : comment.status === "closed" ? "Closed" : "Resolved" }}
          </Badge>
          <strong><bdi>{{ comment.author }}</bdi></strong>
          <span v-if="comment.parentId" class="text-xs text-muted-foreground">Reply<template v-if="replyTo"> to <bdi>{{ replyTo }}</bdi></template></span>
          <time class="text-xs text-muted-foreground" :datetime="comment.createdAt">{{ new Date(comment.createdAt).toLocaleString() }}</time>
          <span v-if="'side' in comment && comment.side" class="text-xs text-muted-foreground">{{ comment.side === "old" ? "Before" : "After" }} line {{ comment.line }}</span>
          <span v-else-if="'reported' in comment && comment.reported" class="text-xs text-muted-foreground">Reported on {{ comment.reported.side === "old" ? "Before" : "After" }} line {{ comment.reported.line }}<template v-if="comment.reported.iteration"> in iteration {{ comment.reported.iteration }}</template> · Not confirmed in this diff</span>
          <span v-else-if="'unplaced' in comment && comment.unplaced" class="text-xs text-muted-foreground">No confirmed location in this diff</span>
          <span v-else-if="'path' in comment" class="text-xs text-muted-foreground">Whole file</span>
          <span v-if="'earlierVersion' in comment && comment.earlierVersion" class="text-xs text-muted-foreground">On an earlier version of this line</span>
        </header>
        <PullMarkdown class="cursor-text select-text" :text="comment.body" :comment="comment" reflow />
      </article>
    </li>
  </ol>
</template>
