import { type InjectionKey, inject } from "vue";

export const hintAttributeKey: InjectionKey<"title" | "data-status-hint"> =
  Symbol("hintAttribute");
export const useHintAttribute = () => inject(hintAttributeKey, "title");
