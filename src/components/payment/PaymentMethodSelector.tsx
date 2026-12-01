import { Zap, Bitcoin, Check, Coins, Landmark } from "lucide-react";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/tr";

/**
 * `crypto_gateway` — any non-Bitcoin coin (USDT, USDC, ETH, SOL…) taken
 * through a gateway; see backend/src/payments/crypto-gateway. A checkout opts
 * in to it through `usePaymentMethods({ supported })`; the others never see it.
 */
export type PaymentMethod = "lightning" | "onchain" | "paypal" | "crypto_gateway" | "bank_transfer";

/**
 * `bank_transfer` — a local transfer (BAC, Ficohsa, Banpaís…) or Tigo Money.
 * Nothing verifies it automatically: the order stays pending until an admin
 * confirms the money arrived in the Dashboard's "Awaiting payment" queue.
 */

interface Props {
  value: PaymentMethod;
  onChange: (method: PaymentMethod) => void;
  disabled?: boolean;
  /** Methods to show. Defaults to all. Disabled methods are hidden entirely. */
  available?: PaymentMethod[];
}

const PayPalIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} xmlns="http://www.w3.org/2000/svg">
    <path d="M7.4 21.5H4.6c-.3 0-.5-.3-.5-.6L6.9 3.6c.1-.4.4-.6.8-.6h6.1c2.7 0 4.6.6 5.5 1.8.8 1.1.9 2.4.5 4-.6 2.9-2.6 4.4-5.9 4.4H11c-.4 0-.7.3-.8.7l-.9 5.9c-.1.4-.4.7-.8.7H7.4z" opacity=".55" />
    <path d="M19.3 8.8c-.6 2.9-2.6 4.4-5.9 4.4H11c-.4 0-.7.3-.8.7l-.9 5.9-.3 1.7c0 .3.2.5.5.5h2.5c.4 0 .7-.3.7-.6l.6-3.7c.1-.4.4-.6.8-.6h.5c2.9 0 5.1-1.2 5.7-4.6.3-1.4.1-2.5-.6-3.3-.2-.2-.5-.4-.9-.6z" />
  </svg>
);

const ALL: PaymentMethod[] = ["lightning", "onchain", "crypto_gateway", "paypal", "bank_transfer"];

// Yandex Lavka pattern: each method is a row with a brand-tinted icon tile
// (48×48 rounded), title + subtitle, and a filled/outlined radio circle on the
// right. Whole row is tappable. No borders on the row itself — only the tile
// and the checkmark carry visual weight.
const META: Record<
  PaymentMethod,
  { label: string; subtitle: string; tileBg: string; iconColor: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  lightning: {
    label: tr("Lightning"),
    subtitle: tr("Instant Bitcoin payment"),
    tileBg: "bg-[#f7931a]/15",
    iconColor: "text-[#f7931a]",
    Icon: ({ className }) => <Zap className={className} />,
  },
  onchain: {
    label: tr("On-chain Bitcoin"),
    subtitle: tr("Send BTC to an address"),
    tileBg: "bg-[#f7931a]/15",
    iconColor: "text-[#f7931a]",
    Icon: ({ className }) => <Bitcoin className={className} />,
  },
  paypal: {
    label: tr("PayPal"),
    subtitle: tr("Card or PayPal balance"),
    tileBg: "bg-[#0070ba]/15",
    iconColor: "text-[#0070ba]",
    Icon: PayPalIcon,
  },
  crypto_gateway: {
    label: tr("Other crypto"),
    subtitle: tr("USDT, USDC, ETH, SOL and more"),
    tileBg: "bg-[#26a17b]/15",
    iconColor: "text-[#26a17b]",
    Icon: ({ className }) => <Coins className={className} />,
  },
  bank_transfer: {
    label: tr("Bank transfer or Tigo Money"),
    subtitle: tr("Confirmed by our team within a few hours"),
    tileBg: "bg-[#0f766e]/15",
    iconColor: "text-[#0f766e]",
    Icon: ({ className }) => <Landmark className={className} />,
  },
};

export function PaymentMethodSelector({ value, onChange, disabled, available }: Props) {
  const methods = ALL.filter((m) => (available ?? ALL).includes(m));

  if (methods.length === 0) {
    return (
      <p className="rounded-radius-md bg-inset p-3 text-sm text-muted-foreground">{tr("No payment methods are currently available. Please try again later.")}</p>
    );
  }

  return (
    <div className="space-y-1">
      {methods.map((m) => {
        const active = value === m;
        const { label, subtitle, tileBg, iconColor, Icon } = META[m];
        return (
          <button
            key={m}
            type="button"
            disabled={disabled}
            onClick={() => onChange(m)}
            aria-pressed={active}
            className={cn(
              "flex w-full items-center gap-3 rounded-radius-md px-2 py-2.5 text-left transition-colors",
              "hover:bg-muted/40",
              disabled && "pointer-events-none opacity-50",
            )}
          >
            <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-radius-md", tileBg)}>
              <Icon className={cn("h-6 w-6", iconColor)} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-bold text-foreground">{label}</span>
              <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{subtitle}</span>
            </span>
            <span
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors",
                active ? "bg-foreground" : "border border-border bg-transparent",
              )}
              aria-hidden
            >
              {active && <Check className="h-3.5 w-3.5 text-background" strokeWidth={3} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
