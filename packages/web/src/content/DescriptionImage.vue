<script setup lang="ts">
import { Image as ImageIcon } from "@lucide/vue";
import { useElementVisibility } from "@vueuse/core";
import { descriptionImageKey } from "@workspace/core/description-markdown";
import { pullRequestUrl } from "@workspace/core/repositories";
import { computed, ref } from "vue";
import { Button } from "@/components/ui/button";
import { useApiClient } from "../api/injection";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { useRequestTerms } from "../repository/provider-presentation";
import { useDescriptionImagePreview } from "./description-image-preview";

const props = defineProps<{ repository: string; number: number; source: string; alt: string }>();
const emit = defineEmits<{ checkingCached: [active: boolean] }>();
const api = useApiClient();
const profile = useWorkspaceProfile();
const terms = useRequestTerms();
const preview = ref<HTMLElement>();
const { image, error, loading, load, unreadable } = useDescriptionImagePreview(
  computed(() => profile.ready && profile.settings.autoLoadDescriptionImages),
  useElementVisibility(preview, {
    scrollTarget: computed(() => preview.value?.closest<HTMLElement>(".detail-pane")),
    rootMargin: "300px 0px",
  }),
  (signal, fresh, onCached) => api.getDescriptionImage(props.repository, props.number, descriptionImageKey(props.source), signal, fresh, onCached),
  checking => emit("checkingCached", checking),
);
</script>

<template>
  <span ref="preview" class="inline-flex max-w-full flex-col items-start gap-1 align-middle">
    <img v-if="image" :src="image" :alt="alt || `${terms.short} description image`" class="h-auto max-w-full" @error="unreadable">
    <Button v-else type="button" variant="quiet" size="xs" class="h-auto max-w-full whitespace-normal text-left" :disabled="loading" @click="load">
      <ImageIcon aria-hidden="true" />
      {{ loading ? "Loading image…" : error ? "Retry image" : "Show image" }}{{ alt ? `: ${alt}` : "" }}
    </Button>
    <span v-if="error" role="status" class="text-sm">{{ error }} <a :href="pullRequestUrl(repository, number)" target="_blank" rel="noopener noreferrer">Open {{ terms.short }}</a></span>
  </span>
</template>
