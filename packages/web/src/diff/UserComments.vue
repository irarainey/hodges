<script setup lang="ts">
import { MessageSquare } from "@lucide/vue";
import type { FileComment, PullComment } from "@workspace/core/contracts";
import { computed } from "vue";
import PullMarkdown from "../content/PullMarkdown.vue";
import { threadComments } from "./comment-threads";

const props = defineProps<{ comments: (FileComment | PullComment)[] }>();
const rows = computed(() => threadComments(props.comments));
const markdownMarkup = /!\[|<img\s|<!--/i;
</script>

<template>
  <ol v-if="rows.length" class="user-comments" aria-label="User comments">
    <li v-for="{ comment, depth, replyTo } in rows" :key="comment.id" :style="{ '--reply-depth': Math.min(depth, 3) }">
      <article class="user-comment" :aria-label="`User comment by ${comment.author}`">
        <header class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="inline-flex items-center gap-1 rounded-full border border-current px-2 text-xs font-medium text-primary">
            <MessageSquare aria-hidden="true" class="size-3.5" />User comment
          </span>
          <strong><bdi>{{ comment.author }}</bdi></strong>
          <span v-if="comment.parentId" class="text-xs text-muted-foreground">Reply<template v-if="replyTo"> to <bdi>{{ replyTo }}</bdi></template></span>
          <time class="text-xs text-muted-foreground" :datetime="comment.createdAt">{{ new Date(comment.createdAt).toLocaleString() }}</time>
          <span v-if="'side' in comment && comment.side" class="text-xs text-muted-foreground">{{ comment.side === "old" ? "Before" : "After" }} line {{ comment.line }}</span>
        </header>
        <PullMarkdown v-if="markdownMarkup.test(comment.body)" class="cursor-text select-text" :text="comment.body" :comment="comment" reflow />
        <p v-else class="cursor-text whitespace-pre-wrap select-text">{{ comment.body }}</p>
      </article>
    </li>
  </ol>
</template>
