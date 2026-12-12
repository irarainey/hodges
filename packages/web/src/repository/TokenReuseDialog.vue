<script setup lang="ts">
import { parseRepository } from "@workspace/core/repositories";
import { ref, useId } from "vue";
import { Button } from "@/components/ui/button";
import type { RepositoryTarget } from "../workspace/workspace";

const emit = defineEmits<{ choose: [targets: RepositoryTarget[]] }>();
const title = useId();
const dialog = ref<HTMLDialogElement>();
const targets = ref<RepositoryTarget[]>([]);
function open(others: RepositoryTarget[]) {
  targets.value = others;
  dialog.value?.showModal();
}
function close() {
  dialog.value?.close();
}
function choose(others: boolean) {
  const selected = others ? targets.value : [];
  close();
  emit("choose", selected);
}
defineExpose({ open, close });
</script>

<template>
  <dialog ref="dialog" class="preferences-dialog" :aria-labelledby="title" @close="targets = []">
    <header class="preferences-header"><h2 :id="title">Use this token for other repositories?</h2></header>
    <div class="grid gap-3 px-6 py-4">
      <p>Hodges can check the same token for these saved repositories:</p>
      <ul class="max-h-36 list-disc overflow-y-auto ps-5">
        <li v-for="{ url } in targets" :key="url" class="wrap-anywhere">{{ parseRepository(url).label }}</li>
      </ul>
      <p>Each successful update clears that repository’s saved reviews and chats. If the access check fails, its current connection and saved work are kept.</p>
    </div>
    <footer class="preferences-footer flex-wrap">
      <Button type="button" size="sm" variant="ghost" @click="close">Cancel</Button>
      <Button type="button" size="sm" variant="outline" @click="choose(false)">Only this repository</Button>
      <Button type="button" size="sm" @click="choose(true)">Check and update all</Button>
    </footer>
  </dialog>
</template>
