import { useEffect, useState } from "react";
import { Landmark } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/input";
import { supabaseDb } from "@/integrations/supabase/client";
import { BANK_INSTRUCTIONS_KEY, HNL_RATE_KEY, formatHNL, useLocalPayment } from "@/hooks/useLocalPayment";
import { cn } from "@/lib/utils";
import { tr, trx } from "@/lib/tr";

/**
 * Settings → Payments → Local money: the lempira rate shown next to every
 * dollar price, and the account details a "Bank or Tigo Money" customer pays
 * into. Both live in global_settings.
 */
export function LocalPaymentCard() {
  const qc = useQueryClient();
  const { hnlPerUsd, bankInstructions, isLoading } = useLocalPayment();
  const [rate, setRate] = useState(String(hnlPerUsd));
  const [text, setText] = useState(bankInstructions);
  useEffect(() => { if (!isLoading) { setRate(String(hnlPerUsd)); setText(bankInstructions); } }, [isLoading, hnlPerUsd, bankInstructions]);

  const save = useMutation({
    mutationFn: async () => {
      const n = Number(rate);
      if (!Number.isFinite(n) || n < 5 || n > 100) throw new Error(tr("The rate should be between 5 and 100 lempiras per dollar."));
      const now = new Date().toISOString();
      const { error } = await supabaseDb.from("global_settings").upsert(
        [
          { key: HNL_RATE_KEY, value: n, updated_at: now },
          { key: BANK_INSTRUCTIONS_KEY, value: text.trim(), updated_at: now },
        ],
        { onConflict: "key" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["local-payment-settings"] });
      toast.success(tr("Saved"));
    },
    onError: (e: Error) => toast.error(e.message || tr("Could not save")),
  });

  const n = Number(rate);
  const dirty = (Number.isFinite(n) && n !== hnlPerUsd) || text.trim() !== bankInstructions.trim();

  return (
    <section className="mt-space-4 rounded-radius-md bg-card">
      <div className="flex flex-col gap-space-2 p-space-6">
        <h3 className="text-panel-title flex items-center gap-space-2">
          <Landmark className="h-5 w-5" />{tr("Local money: lempiras, bank and Tigo Money")}
        </h3>
        <p className="type-body text-muted-foreground">
          {tr("Prices stay in dollars. The rate only draws the approximate lempira amount next to them, and the account details are shown to customers who pick “Bank transfer or Tigo Money”.")}
        </p>
      </div>
      <div className="space-y-4 px-space-6 pb-space-6">
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="hnl-rate">{tr("Lempiras per 1 USD")}</label>
          <input
            id="hnl-rate"
            type="number"
            step="0.01"
            min="5"
            max="100"
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            className={cn(fieldClass, "w-[140px] tabular-nums")}
          />
          {Number.isFinite(n) && n > 0 && (
            <p className="mt-1 text-meta text-muted-foreground">{trx("A $50 plan shows as ≈ {l}", { l: formatHNL(5000, n) })}</p>
          )}
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="bank-text">{tr("Where customers send the money")}</label>
          <textarea
            id="bank-text"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 1500))}
            placeholder={"BAC Honduras · Cuenta de ahorro 7XXXXXXXX · A nombre de …\nFicohsa · Cuenta 2XXXXXXXXX · A nombre de …\nTigo Money · 9XXX-XXXX · A nombre de …"}
            className={cn(fieldClass, "h-auto w-full py-2")}
          />
          <p className="mt-1 text-meta text-muted-foreground">{tr("Shown exactly as written. Turn the method on in the list above once this is filled in.")}</p>
        </div>
        <Button onClick={() => save.mutate()} disabled={!dirty} loading={save.isPending} loadingText={tr("Saving…")}>{tr("Save")}</Button>
      </div>
    </section>
  );
}
