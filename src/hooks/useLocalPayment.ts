import { useQuery } from "@tanstack/react-query";
import { supabaseDb } from "@/integrations/supabase/client";

/**
 * Local-money settings, both in `global_settings` (readable by anyone):
 *
 * - `hnl_per_usd` — how many lempiras one dollar buys. Prices stay in USD
 *   everywhere; this only draws "≈ L 1,325" next to them, so a local customer
 *   doesn't have to do the sum in their head. Edited in Settings → Payments.
 * - `bank_transfer_instructions` — the account numbers and Tigo Money number
 *   a customer pays into when they pick "Bank or Tigo Money" at checkout.
 */
export const HNL_RATE_KEY = "hnl_per_usd";
export const BANK_INSTRUCTIONS_KEY = "bank_transfer_instructions";

/** Used until an admin saves a rate. Close to the BCH reference rate. */
export const DEFAULT_HNL_PER_USD = 26.5;

export interface LocalPaymentSettings {
  hnlPerUsd: number;
  bankInstructions: string;
}

export function useLocalPayment(): LocalPaymentSettings & { isLoading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: ["local-payment-settings"],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<LocalPaymentSettings> => {
      const { data, error } = await supabaseDb
        .from("global_settings")
        .select("key, value")
        .in("key", [HNL_RATE_KEY, BANK_INSTRUCTIONS_KEY]);
      if (error) throw error;
      const map = new Map((data ?? []).map((r: { key: string; value: unknown }) => [r.key, r.value]));
      const rate = Number(map.get(HNL_RATE_KEY));
      const text = map.get(BANK_INSTRUCTIONS_KEY);
      return {
        hnlPerUsd: Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_HNL_PER_USD,
        bankInstructions: typeof text === "string" ? text : "",
      };
    },
  });
  return {
    hnlPerUsd: data?.hnlPerUsd ?? DEFAULT_HNL_PER_USD,
    bankInstructions: data?.bankInstructions ?? "",
    isLoading,
  };
}

/** "L 1,325" — whole lempiras, the way prices are written on the island. */
export function formatHNL(cents: number, hnlPerUsd: number): string {
  const lempiras = Math.round((cents / 100) * hnlPerUsd);
  return `L ${lempiras.toLocaleString("en-US")}`;
}
