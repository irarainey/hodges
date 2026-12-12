<script setup lang="ts">
import { maxReviewModels } from "@workspace/core/repositories";
import { computed, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LoadingStatus from "@/components/ui/LoadingStatus.vue";
import { useSession } from "../account/session";
import { groupModels } from "./model-catalog";
import { usePreferences } from "./preferences";

const props = defineProps<{ id: string; active: boolean }>();
const models = defineModel<string[]>({ required: true });
const preferences = usePreferences();
const session = useSession();
const groups = computed(() => groupModels(preferences.models));
const missing = computed(() => preferences.unavailableModels(models.value));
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
  if (active && github) void preferences.loadModels(true);
}, { immediate: true });
</script>

<template>
  <LoadingStatus v-if="preferences.modelsLoading" class="notice">Loading available Copilot models…</LoadingStatus>
  <p v-if="missing.length" role="status" class="notice">
    Currently unavailable on GitHub Copilot: {{ missing.join(", ") }}.
    {{ models.some(id => id && !missing.includes(id)) ? "Reviews can continue with your other selected models." : "Choose another model, use Copilot default, or retry when access returns." }}
    Your saved choices haven't changed.
  </p>
  <fieldset v-for="section in sections" :key="section.title" class="min-w-0 space-y-2" :class="{ 'border-t pt-2': section.extras }">
    <legend class="eyebrow pr-2">{{ section.title }}</legend>
    <p v-if="section.extras" :id="section.helpId" class="muted">
      Add up to two models for a second opinion. Each reviews the same changes, then Hodges combines their findings. This uses more tokens and takes longer.
      <span v-if="!models[0]?.trim()">Choose a specific primary model before adding another.</span>
    </p>
    <p v-else :id="section.helpId" class="muted">{{ session.status?.mode === "byok" ? "Enter a model or deployment ID, or leave this blank to use your connection’s default model." : "Keep the Copilot default or choose a model for your reviews." }}</p>
    <div v-for="{ model, index } in section.fields" :key="index" class="grid gap-1">
      <label :for="fieldId(index)">{{ section.extras ? `Additional model ${index}` : session.status?.mode === "github" ? "Copilot model" : "Model or deployment ID" }}</label>
      <div class="flex items-center gap-2">
        <select v-if="session.status?.mode === 'github'" :id="fieldId(index)" :value="model" :disabled="preferences.modelsLoading || !!preferences.modelsError" class="select-control min-w-0 flex-1 disabled:opacity-50"
          :aria-describedby="section.helpId" @change="select(index, ($event.target as HTMLSelectElement).value)">
          <option value="" :disabled="models.length > 1">{{ models.length === 1 ? "Copilot default" : "Choose a model" }}</option>
          <option v-if="model && !preferences.models.some(option => option.id === model)" :value="model">{{ preferences.modelsLoading ? "Loading model name…" : `${model} (${preferences.modelsError ? "saved" : "not in the current model list"})` }}</option>
          <optgroup v-for="group in groups" :key="group.label" :label="group.label">
            <option v-for="option in group.options" :key="option.id" :value="option.id" :disabled="model !== option.id && models.includes(option.id)">{{ option.name }}</option>
          </optgroup>
        </select>
        <Input v-else :id="fieldId(index)" :model-value="model" maxlength="200" autocomplete="off" :placeholder="index ? 'Model or deployment ID' : session.status?.model"
          :aria-describedby="section.helpId" @update:model-value="select(index, String($event))" />
        <Button v-if="section.extras" type="button" size="sm" variant="outline" :aria-label="`Remove additional model ${index}`" @click="models = models.filter((_, i) => i !== index)">Remove</Button>
      </div>
    </div>
    <Button v-if="section.extras && models.length < maxReviewModels" type="button" size="sm" variant="outline" :disabled="models.some(id => !id.trim())" @click="models = [...models, '']">Add model</Button>
  </fieldset>
  <p class="muted"><slot /></p>
  <p v-if="preferences.modelsError" role="alert" class="notice">{{ preferences.modelsError }} <Button type="button" size="sm" variant="ghost" @click="preferences.loadModels(true)">Retry loading models</Button></p>
  <p v-else-if="session.status?.mode === 'github' && !preferences.modelsLoading && !preferences.models.length" class="muted">No additional models are available for this account.</p>
  <Button v-if="preferences.githubConnection && !preferences.modelsError" type="button" size="sm" variant="outline" :disabled="preferences.modelsLoading" @click="preferences.loadModels(true)">Refresh model list</Button>
  <p v-if="preferences.modelError" role="alert" class="notice">{{ preferences.modelError }}</p>
</template>
