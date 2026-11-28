<script setup lang="ts">
import { maxReviewModels } from "@workspace/core/repositories";
import { computed, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { groupModels } from "../review/model-catalog";
import { usePreferences } from "../stores/preferences";
import { useSession } from "../stores/session";

const props = defineProps<{ id: string; active: boolean }>();
const models = defineModel<string[]>({ required: true });
const preferences = usePreferences();
const session = useSession();
const groups = computed(() => groupModels(preferences.models));
const sections = computed(() => {
  const fields = models.value.map((model, index) => ({ model, index }));
  return [
    { title: "Primary model", helpId: `${props.id}-primary-help`, extras: false, fields: fields.slice(0, 1) },
    { title: "Rubberduck", helpId: `${props.id}-rubberduck-help`, extras: true, fields: fields.slice(1) },
  ];
});
const fieldId = (index: number) => index ? `${props.id}-${index + 1}` : props.id;
function select(index: number, value: string) {
  models.value = models.value.map((id, i) => i === index ? value : id);
}
watch([() => props.active, () => preferences.githubConnection], ([active, github]) => {
  if (active && github) void preferences.loadModels();
}, { immediate: true });
</script>

<template>
  <fieldset v-for="section in sections" :key="section.title" class="min-w-0 space-y-2" :class="{ 'border-t pt-2': section.extras }">
    <legend class="eyebrow pr-2">{{ section.title }}</legend>
    <p v-if="section.extras" :id="section.helpId" class="muted">
      Add up to two other models to review the same changes independently and combine their findings. A multi-model review uses more tokens and takes longer than a single-model review.
      <template v-if="!models[0]?.trim()">Choose a named primary model above to add a reviewer.</template>
    </p>
    <p v-else :id="section.helpId" class="muted">
      This model reviews on its own unless you add a Rubberduck reviewer.
      <template v-if="session.status?.mode === 'byok'">Use a model or deployment ID from this connection, or leave it blank to use {{ session.status.model }}.</template>
    </p>
    <div v-for="{ model, index } in section.fields" :key="index" class="grid gap-1">
      <label :for="fieldId(index)">{{ section.extras ? `Additional reviewer ${index}` : session.status?.mode === "github" ? "Copilot model" : "Model or deployment ID" }}</label>
      <div class="flex items-center gap-2">
        <select v-if="session.status?.mode === 'github'" :id="fieldId(index)" :value="model" class="select-control min-w-0 flex-1"
          :aria-describedby="section.helpId" @change="select(index, ($event.target as HTMLSelectElement).value)">
          <option value="" :disabled="models.length > 1">{{ models.length === 1 ? "Copilot default" : "Choose a model" }}</option>
          <option v-if="model && !preferences.models.some(option => option.id === model)" :value="model">{{ model }} ({{ preferences.modelsLoading || preferences.modelsError ? "saved" : "not in the current model list" }})</option>
          <optgroup v-for="group in groups" :key="group.label" :label="group.label">
            <option v-for="option in group.options" :key="option.id" :value="option.id" :disabled="model !== option.id && models.includes(option.id)">{{ option.name }}</option>
          </optgroup>
        </select>
        <Input v-else :id="fieldId(index)" :model-value="model" maxlength="200" autocomplete="off" :placeholder="index ? 'Model or deployment ID' : session.status?.model"
          :aria-describedby="section.helpId" @update:model-value="select(index, String($event))" />
        <Button v-if="section.extras" type="button" size="sm" variant="outline" :aria-label="`Remove additional reviewer ${index}`" @click="models = models.filter((_, i) => i !== index)">Remove</Button>
      </div>
    </div>
    <Button v-if="section.extras && models.length < maxReviewModels" type="button" size="sm" variant="outline" :disabled="models.some(id => !id.trim())" @click="models = [...models, '']">Add reviewer</Button>
  </fieldset>
  <p class="muted"><slot /></p>
  <p v-if="preferences.modelsLoading" role="status" class="muted">Loading available models…</p>
  <p v-else-if="preferences.modelsError" role="alert" class="notice">{{ preferences.modelsError }} <Button type="button" size="sm" variant="ghost" @click="preferences.loadModels(true)">Retry</Button></p>
  <p v-else-if="session.status?.mode === 'github' && !preferences.models.length" class="muted">No additional models are available for this account.</p>
  <p v-if="preferences.modelError" role="alert" class="notice">{{ preferences.modelError }}</p>
</template>
