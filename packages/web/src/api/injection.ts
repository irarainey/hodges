import type { ApiClient } from "@workspace/core/contracts";
import { type InjectionKey, inject } from "vue";

export const apiKey: InjectionKey<ApiClient> = Symbol("apiClient");

export function useApiClient(): ApiClient {
  const api = inject(apiKey);
  if (!api) throw new Error("API client is not provided.");
  return api;
}
