import { type InjectionKey, inject, provide, ref } from "vue";

const pullImages: InjectionKey<{
  repository: string;
  number: () => number | undefined;
  checkingCached: (active: boolean) => void;
}> = Symbol("pull images");

export function providePullImages(
  repository: string,
  number: () => number | undefined,
) {
  const checks = ref(0);
  provide(pullImages, {
    repository,
    number,
    checkingCached: (active) => {
      checks.value += active ? 1 : -1;
    },
  });
  return checks;
}

export function usePullImages() {
  const context = inject(pullImages);
  if (!context) throw new Error("Pull image context is not provided.");
  return context;
}
