import { Award } from "lucide-react";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/tr";

/**
 * "Founding partner" — one of the first businesses on EverySub (set by an
 * admin, providers.founding_partner). Shown beside the name on the business
 * page, its plans and its mini-site.
 */
export function FoundingPartnerBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-primary/12 px-2.5 py-1 text-[12px] font-semibold leading-none text-primary",
        className,
      )}
      title={tr("One of the first businesses to join EverySub on Roatán")}
    >
      <Award className="h-3.5 w-3.5" />
      {tr("Founding partner")}
    </span>
  );
}
