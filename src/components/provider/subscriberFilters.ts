import { addDaysISO, addMonthsISO } from "@/lib/timezone";
import { isPendingPayment } from "@/lib/subscriptionApprove";
import type { SubscriberRow } from "@/services/subscribers";

/**
 * The filters on a business's subscriber list: which state a subscription is
 * in, and which dates it covers. Kept out of the component so the rules can be
 * read — and tested — without a screen.
 */

export const STATUS_FILTERS = ["all", "active", "awaiting", "paused", "expired", "cancelled"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const PERIOD_FILTERS = ["all", "month", "last_month", "custom"] as const;
export type PeriodFilter = (typeof PERIOD_FILTERS)[number];

/**
 * One bucket per row, so the counts on the chips add up.
 *
 * Unpaid wins over everything but cancelled: "who hasn't paid" is the
 * question the filter exists for, and a pending row whose dates have passed is
 * still money owed. An `active` row past its end date is expired in practice
 * even before the nightly job flips the column.
 */
export function statusBucket(r: Pick<SubscriberRow, "status" | "paymentStatus" | "end">, today: string): Exclude<StatusFilter, "all"> | null {
  const s = String(r.status ?? "").toLowerCase();
  if (s === "cancelled" || s === "canceled" || s === "refunded") return "cancelled";
  if (isPendingPayment({ payment_status: r.paymentStatus }) || s === "pending" || s === "pending_payment") return "awaiting";
  if (s === "paused") return "paused";
  const end = (r.end ?? "").slice(0, 10);
  if (s === "expired" || s === "completed" || s === "ended") return "expired";
  if (s === "active" || s === "pending_schedule") return end && end < today ? "expired" : "active";
  return null;
}

/** Inclusive YYYY-MM-DD bounds of a period, or null for all time. */
export function periodBounds(k: PeriodFilter, today: string, from: string, to: string): { from: string; to: string } | null {
  const monthStart = `${today.slice(0, 7)}-01`;
  if (k === "month") return { from: monthStart, to: addDaysISO(addMonthsISO(monthStart, 1), -1) };
  if (k === "last_month") return { from: addMonthsISO(monthStart, -1), to: addDaysISO(monthStart, -1) };
  if (k === "custom") {
    if (!from && !to) return null;
    return { from: from || "0000-01-01", to: to || from || today };
  }
  return null;
}

/**
 * Does the subscription's period touch the range? A row with no dates is kept
 * only when no period is chosen — there is nothing to place it by.
 */
export function overlapsPeriod(r: Pick<SubscriberRow, "start" | "end">, b: { from: string; to: string } | null): boolean {
  if (!b) return true;
  const start = (r.start ?? "").slice(0, 10);
  const end = (r.end ?? "").slice(0, 10) || start;
  if (!start && !end) return false;
  return (start || end) <= b.to && end >= b.from;
}
