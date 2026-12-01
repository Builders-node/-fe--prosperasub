import { format } from "date-fns";
import { endDateFor } from "@/lib/services/planPeriod";
import type { CheckoutPlan } from "./planCheckoutModel";
import { readAttribution } from "@/lib/attribution";

/**
 * Where a purchase is written, per service.
 *
 * This is the one thing the unified checkout cannot make uniform yet. A paid
 * subscription lives in its legacy table and everything that reads it —
 * renewals, access verification at the door, the reconcile cron, the
 * provider's own screens — points there. Collapsing the tables is phase F.
 *
 * So the screen is one screen, and this is the seam: four row shapes, built
 * from the same answers, each named after the table it belongs to. When phase
 * F lands, three of these functions go and the fourth stays.
 */

export interface CheckoutAnswers {
  /**
   * The legacy tables keep `user_id` as TEXT — Google logins historically
   * stored the auth id, not a uuid — while `provider_subscriptions` is uuid
   * and rejects anything else with a 22P02 that fails the whole insert. So the
   * caller supplies both and each writer takes the one its table can hold.
   */
  userId: string;
  userUuid: string | null;
  startDate: string;              // yyyy-mm-dd
  periods: number;
  people: number;
  /** Base price, before the payment-method fee. */
  totalCents: number;
  /** What the customer is actually charged. */
  chargedCents: number;
  /** VAT charged on top for this row — the business's, so not part of the surcharge. */
  vatCents?: number;
  paymentMethod: string;
  phone: string;
  notes: string;
  customerName: string | null;
  customerEmail: string | null;
  address: string;
  area: string;
  /** Whatever the plan's selection group offered, as chosen. */
  selections: string[];
  /**
   * A promo code and what it takes off.
   *
   * The price columns keep the FULL figure — the business is paid on them and
   * did not agree to a sale — and the reduction sits beside them, exactly as
   * `surcharge_cents` does for the payment fee. A database trigger recomputes
   * the discount from the row and refuses anything larger, so these two are a
   * claim rather than an instruction.
   */
  promoCode?: string | null;
  promoDiscountCents?: number;
  /**
   * The business's own automatic discount (sale, new-customer, pay-ahead) and
   * what it takes off. Same contract as the promo: a claim the `discount_guard`
   * trigger re-prices. Never together with a promo code — the better one wins.
   */
  offerDiscountId?: string | null;
  offerDiscountCents?: number;
  /**
   * Bonus balance spent on this order.
   *
   * A claim, not an instruction: `bonus_spend_on_order` re-reads the balance
   * when the row lands and refuses the whole insert if it is not there — which
   * is the right failure, because a checkout that fails is recoverable and a
   * customer charged less than they had is not.
   */
  creditAppliedCents?: number;
}

export interface SubscriptionWrite {
  table: string;
  row: Record<string, unknown>;
}

/**
 * The end of `periods` periods of this plan, in the plan's own unit.
 *
 * Delegates to the one period vocabulary — this file used to keep its own
 * switch, which is exactly how a yearly plan once sold a month.
 */
export function endDateOf(plan: CheckoutPlan, startISO: string, periods: number): Date {
  return endDateFor(startISO, plan.period, periods);
}

export function buildSubscriptionWrite(
  plan: CheckoutPlan,
  a: CheckoutAnswers,
  /** Merged over the row — the cart's batch id, a payment reference, a paid status. */
  extra: Record<string, unknown> = {},
): SubscriptionWrite {
  const end = format(endDateOf(plan, a.startDate, a.periods), "yyyy-MM-dd");
  const offerCents = a.offerDiscountId ? Math.max(0, Math.min(a.offerDiscountCents ?? 0, a.totalCents)) : 0;
  const discount = offerCents > 0 ? 0 : Math.max(0, Math.min(a.promoDiscountCents ?? 0, a.totalCents));
  // The fee is charged on what actually moves, so it is measured against the
  // discounted figure rather than the list price.
  const surcharge = Math.max(0, a.chargedCents - (a.totalCents - discount - offerCents) - Math.max(0, a.vatCents ?? 0));
  const promo = {
    ...(a.promoCode && offerCents === 0
      ? { promo_code: a.promoCode.toUpperCase(), promo_discount_cents: discount }
      : {}),
    ...(offerCents > 0 ? { offer_discount_id: a.offerDiscountId, offer_discount_cents: offerCents } : {}),
  };
  const credit = a.creditAppliedCents && a.creditAppliedCents > 0
    ? { credit_applied_cents: Math.round(a.creditAppliedCents) }
    : {};
  const included = (plan.unitQuantity ?? 0) * Math.max(1, a.periods);
  // Never a token id when the account's own id is known: "google-…" in a
  // user_id column is an order nobody can be found from.
  const userId = a.userUuid || a.userId;

  if (plan.service === "food") {
    return {
      table: "food_subscriptions",
      row: withExtra({
        user_id: userId,
        provider_id: plan.providerLegacyId,
        meal_plan_id: plan.subjectPlanId,
        weekly_price_cents: plan.unitCents,
        surcharge_cents: surcharge,
        commitment_weeks: a.periods,
        started_at: a.startDate,
        end_date: end,
        status: "pending",
        payment_status: "pending",
        payment_method: a.paymentMethod,
        customer_name: a.customerName,
        customer_whatsapp: a.phone || null,
        residence: a.area || null,
        delivery_address: a.address || null,
        notes: a.notes || null,
        selected_meals: a.selections.length ? a.selections : null,
        ...promo,
        ...credit,
      }, extra),
    };
  }

  if (plan.service === "cleaning") {
    return {
      table: "cleaning_subscriptions",
      row: withExtra({
        user_id: userId,
        package_id: plan.subjectPlanId,
        start_date: a.startDate,
        end_date: end,
        service_start_date: a.startDate,
        service_end_date: end,
        paid_until: end,
        billing_period_months: a.periods,
        monthly_price_cents: plan.unitCents,
        total_price_cents: a.totalCents,
        surcharge_cents: surcharge,
        // How many visits the period buys. It used to be computed from
        // `cleanings_per_month`; the same number now sits on the plan as a
        // quantity and a noun, so this line does not know what a cleaning is.
        cleanings_remaining: included,
        payment_status: "pending",
        payment_method: a.paymentMethod,
        is_active: false,
        subscription_status: "pending_payment",
        apartment_note: a.address || null,
        // `cleaning_subscriptions` has no `notes`: its "Access notes" column
        // (gate code, keys, dog) is what the business reads, so the
        // customer's comment goes there. It used to be dropped.
        admin_notes: a.notes || null,
        customer_whatsapp: a.phone || null,
        ...promo,
        ...credit,
      }, extra),
    };
  }

  if (plan.service === "beach") {
    // A beach membership is a universal subscription now. The legacy row is
    // still created — by a database trigger, from this one — for the readers
    // that have not moved yet, which is why nothing here writes it directly.
    return {
      table: "provider_subscriptions",
      row: withExtra({
        provider_id: plan.providerUniversalId,
        plan_id: plan.universalId,
        user_id: a.userUuid,
        start_date: a.startDate,
        end_date: end,
        price_cents: a.totalCents,
        periods_paid: a.periods,
        payment_status: "pending",
        payment_method: a.paymentMethod,
        status: "pending_payment",
        customer_whatsapp: a.phone || null,
        notes: a.notes || null,
        source_service_key: "beach",
        // The mirror reads these to fill the legacy row's own columns: it has
        // a name, an email and a headcount where the universal table has one
        // metadata object.
        metadata: {
          plan_name: plan.name,
          provider_name: plan.providerName,
          period: plan.period,
          periods: a.periods,
          people: Math.max(1, a.people),
          customer_name: a.customerName,
          customer_email: a.customerEmail,
          surcharge_cents: surcharge,
          attribution: readAttribution(),
        },
        ...promo,
        ...credit,
      }, extra),
    };
  }

  return {
    table: "provider_subscriptions",
    row: withExtra({
      provider_id: plan.providerUniversalId,
      plan_id: plan.universalId,
      user_id: a.userUuid,
      start_date: a.startDate,
      end_date: end,
      price_cents: a.totalCents,
      periods_paid: a.periods,
      payment_status: "pending",
      payment_method: a.paymentMethod,
      status: "pending",
      customer_whatsapp: a.phone || null,
      notes: a.notes || null,
      selections: a.selections.length ? a.selections : null,
      service_address: a.address || null,
      // `provider_subscriptions` has no columns for the plan's name or the
      // processing fee, and a purchase has to survive the plan being renamed.
      metadata: {
        plan_name: plan.name,
        provider_name: plan.providerName,
        period: plan.period,
        periods: a.periods,
        people: plan.pricingMode === "per_person" ? Math.max(1, a.people) : null,
        unit_price_cents: plan.unitCents,
        pricing_mode: plan.pricingMode,
        included_quantity: plan.unitQuantity,
        included_unit: plan.unitLabel,
        customer_name: a.customerName,
        customer_email: a.customerEmail,
        surcharge_cents: surcharge,
        total_charged_cents: a.chargedCents,
        // Which ad / landing variant sold it — see lib/attribution.ts.
        attribution: readAttribution(),
        // The employee who sold it (QR ?staff=CODE), for their bonus.
        staff_code: readAttribution()?.staff?.toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 32) || null,
      },
      ...promo,
      ...credit,
    }, extra),
  };
}

const withExtra = (row: Record<string, unknown>, extra: Record<string, unknown>) => ({ ...row, ...extra });
