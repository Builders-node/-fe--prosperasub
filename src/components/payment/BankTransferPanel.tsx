import { useState } from "react";
import { Copy, Landmark } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/input";
import { formatUSD } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { formatHNL, useLocalPayment } from "@/hooks/useLocalPayment";
import { tr, trx } from "@/lib/tr";

/**
 * Pay by local bank transfer or Tigo Money.
 *
 * Most people on Roatán have a BAC or Ficohsa account or a Tigo Money wallet,
 * and far fewer have PayPal or Bitcoin. Nothing here can check that the money
 * arrived, so the order is saved as pending and an admin confirms it in the
 * Dashboard's "Awaiting payment" queue; the business is told only then.
 *
 * The account details are whatever an admin wrote in Settings → Payments.
 */
interface Props {
  totalCents: number;
  /** An order number the customer puts in the transfer's description. */
  orderCode: string;
  submitting?: boolean;
  onSent: (reference: string) => void;
  onBack?: () => void;
}

export function BankTransferPanel({ totalCents, orderCode, submitting, onSent, onBack }: Props) {
  const { hnlPerUsd, bankInstructions } = useLocalPayment();
  const [reference, setReference] = useState("");
  const lempiras = formatHNL(totalCents, hnlPerUsd);

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toast.success(tr("Copied")),
      () => undefined,
    );
  };

  return (
    <section className="rounded-radius-md bg-card p-4">
      <h2 className="mb-1 flex items-center gap-2 text-xl font-semibold tracking-[-0.02em] text-foreground">
        <Landmark className="h-5 w-5 text-[#0f766e]" />
        {tr("Pay by bank transfer or Tigo Money")}
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        {tr("Send the amount below, then tap the button. We confirm transfers within a few hours, 8 AM to 8 PM.")}
      </p>

      <div className="mb-3 grid grid-cols-2 gap-2">
        <div className="rounded-radius-md bg-inset p-3">
          <p className="text-meta text-muted-foreground">{tr("In lempiras")}</p>
          <p className="text-lg font-semibold tabular-nums text-foreground">{lempiras}</p>
        </div>
        <div className="rounded-radius-md bg-inset p-3">
          <p className="text-meta text-muted-foreground">{tr("In dollars")}</p>
          <p className="text-lg font-semibold tabular-nums text-foreground">{formatUSD(totalCents)}</p>
        </div>
      </div>
      <p className="mb-4 text-meta text-muted-foreground">
        {trx("Rate used: 1 USD = L {rate}. Pay either amount.", { rate: hnlPerUsd.toFixed(2) })}
      </p>

      <div className="mb-3 rounded-radius-md bg-inset p-3">
        <p className="mb-1 text-meta font-semibold text-foreground">{tr("Where to send it")}</p>
        {bankInstructions.trim() ? (
          <pre className="whitespace-pre-wrap break-words font-sans text-sm text-foreground">{bankInstructions}</pre>
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Our team will send you the account details on WhatsApp right after you place the order.")}</p>
        )}
      </div>

      <button
        type="button"
        onClick={() => copy(orderCode)}
        className="mb-4 flex w-full items-center justify-between rounded-radius-md bg-inset p-3 text-left"
      >
        <span>
          <span className="block text-meta text-muted-foreground">{tr("Write this in the transfer description")}</span>
          <span className="block font-mono text-base font-semibold text-foreground">{orderCode}</span>
        </span>
        <Copy className="h-4 w-4 text-muted-foreground" />
      </button>

      <label className="mb-1 block text-sm font-medium text-foreground" htmlFor="bank-ref">
        {tr("Transfer or receipt number (optional)")}
      </label>
      <input
        id="bank-ref"
        value={reference}
        onChange={(e) => setReference(e.target.value.slice(0, 80))}
        placeholder={tr("e.g. 123456789")}
        className={cn(fieldClass, "mb-4 w-full")}
      />

      <Button
        size="lg"
        className="w-full"
        loading={submitting}
        disabled={submitting}
        onClick={() => onSent(reference.trim())}
      >
        {tr("I've sent the payment")}
      </Button>
      {onBack && (
        <Button variant="ghost" className="mt-2 w-full" onClick={onBack} disabled={submitting}>
          {tr("Choose another way to pay")}
        </Button>
      )}
    </section>
  );
}

/** Short, readable order code: "ES-4F7A2C". */
export function orderCodeFor(id: string | null | undefined): string {
  const clean = String(id ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return `ES-${clean.slice(-6) || "000000"}`;
}
