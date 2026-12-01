import { cn } from "@/lib/utils";
import { formatHNL, useLocalPayment } from "@/hooks/useLocalPayment";

/**
 * "≈ L 1,325" beside a dollar price. Honduran customers think in lempiras;
 * the charge itself stays in USD, so this is always marked as approximate.
 */
export function LempiraHint({ cents, className }: { cents: number; className?: string }) {
  const { hnlPerUsd } = useLocalPayment();
  if (!Number.isFinite(cents) || cents <= 0) return null;
  return (
    <span className={cn("whitespace-nowrap text-muted-foreground tabular-nums", className)}>
      ≈ {formatHNL(cents, hnlPerUsd)}
    </span>
  );
}
