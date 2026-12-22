import type { PaymentProvider, ProviderConfig } from "./types";
import { mockProvider } from "./mock";
import { paymobProvider } from "./paymob";

/** سجل المزوّدين — إضافة بوابة جديدة = سطر واحد هنا */
const registry: Record<string, PaymentProvider> = {
  mock: mockProvider,
  paymob: paymobProvider,
};

export function getProvider(id: string | null | undefined): PaymentProvider {
  const key = String(id || "mock").toLowerCase();
  return registry[key] || registry.mock;
}

export function listProviders(): { id: string; configured: (cfg: ProviderConfig) => boolean }[] {
  return Object.values(registry).map((p) => ({ id: p.id, configured: (cfg) => p.isConfigured(cfg) }));
}

export * from "./types";
