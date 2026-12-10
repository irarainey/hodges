<script setup lang="ts">
import type { PullComment } from "@workspace/core/contracts";
import { pullImageKey } from "@workspace/core/description-markdown";
import { computed } from "vue";
import MarkdownText from "./MarkdownText";
import PullImage from "./PullImage.vue";
import { usePullImages } from "./pull-image-context";

defineProps<{ text: string; reflow?: boolean; comment?: PullComment }>();
const context = usePullImages();
const number = computed(context.number);
</script>

<template>
  <MarkdownText :text="text" :reflow="reflow" class="wrap-anywhere">
    <template #descriptionImage="{ src, alt }">
      <PullImage v-if="number" :key="`${number}:${comment?.id ?? ''}:${src}`" :repository="context.repository" :number="number"
        :image-key="pullImageKey(src, comment)" :alt="alt" :in-comment="!!comment" @checking-cached="context.checkingCached" />
    </template>
  </MarkdownText>
</template>
