<script setup lang="ts">
import { Trash2 } from "@lucide/vue";
import type { ReviewChatSummary } from "@workspace/core/contracts";
import { Button } from "@/components/ui/button";
import RepositoryLink from "../../repository/RepositoryLink.vue";
import { conversationName } from "./chat-target";

defineProps<{ repository: string; threads: ReviewChatSummary[]; current?: boolean; deleting?: boolean }>();
defineEmits<{ open: [thread: ReviewChatSummary]; deleteHistory: [thread: ReviewChatSummary] }>();
</script>

<template>
  <ul class="mt-3 grid gap-2">
    <li v-for="item in threads" :key="item.id" class="flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" :data-chat-id="item.id" class="h-auto min-w-0 flex-1 flex-wrap justify-between gap-x-3 whitespace-normal py-2 text-left" @click="$emit('open', item)">
        <span class="min-w-0 wrap-anywhere">{{ item.commit && !item.title ? "Commit conversation" : conversationName(item, !!current) }}
          <span v-if="item.title && item.filePath" class="muted block text-xs font-normal">{{ item.label }}</span>
          <span v-if="!current" class="muted block text-xs font-normal">{{ item.archived ? "Archived" : "Earlier review" }}</span>
        </span>
        <span v-if="item.commit && !item.title" class="sr-only">{{ item.commit.slice(0, 8) }}</span>
        <time class="muted font-normal" :datetime="new Date(item.updatedAt).toISOString()">{{ new Date(item.updatedAt).toLocaleString() }}</time>
      </Button>
      <RepositoryLink v-if="item.commit" :repository="repository" :reference="item.commit" />
      <Button v-if="!current" type="button" size="icon-sm" variant="ghost" class="hover:text-destructive" :disabled="deleting"
        :aria-label="`Delete conversation: ${conversationName(item, false)}`" title="Permanently delete conversation" @click="$emit('deleteHistory', item)">
        <Trash2 aria-hidden="true" />
      </Button>
    </li>
  </ul>
</template>
