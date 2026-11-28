<script setup lang="ts">
import { computed, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { groupModels } from "../review/model-catalog";
import { usePreferences } from "../stores/preferences";
import { useSession } from "../stores/session";

const props = defineProps<{ id: string; active: boolean }>();
const model = defineModel<string>({ required: true });
const preferences = usePreferences();
const session = useSession();
const groups = computed(() => groupModels(preferences.models));
watch([() => props.active, () => preferences.githubConnection], ([active, github]) => {
  if (active && github) void preferences.loadModels();
}, { immediate: true });
</script>

<template>
  <label :for="id">{{ session.status?.mode === "github" ? "Copilot model" : "Model or deployment ID" }}</label>
  <select v-if="session.status?.mode === 'github'" :id="id" v-model="model" class="select-control" :aria-describedby="`${id}-help`">
    <option value="">Copilot default</option>
    <option v-if="model && !preferences.models.some(option => option.id === model)" :value="model">{{ model }} ({{ preferences.modelsLoading || preferences.modelsError ? "saved" : "not in the current model list" }})</option>
    <optgroup v-for="group in groups" :key="group.label" :label="group.label">
      <option v-for="option in group.options" :key="option.id" :value="option.id">{{ option.name }}</option>
    </optgroup>
  </select>
  <Input v-else :id="id" v-model="model" maxlength="200" autocomplete="off" :placeholder="session.status?.model" :aria-describedby="`${id}-help`" />
  <p :id="`${id}-help`" class="muted">
    <template v-if="session.status?.mode === 'byok'">Keep your connection’s default model or choose a different one for reviews. Leave blank to use {{ session.status.model }}. </template>
    <slot />
  </p>
  <p v-if="preferences.modelsLoading" role="status" class="muted">Loading available models…</p>
  <p v-else-if="preferences.modelsError" role="alert" class="notice">{{ preferences.modelsError }} <Button type="button" size="sm" variant="ghost" @click="preferences.loadModels(true)">Retry</Button></p>
  <p v-else-if="session.status?.mode === 'github' && !preferences.models.length" class="muted">No additional models are available for this account.</p>
  <p v-if="preferences.modelError" role="alert" class="notice">{{ preferences.modelError }}</p>
</template>
