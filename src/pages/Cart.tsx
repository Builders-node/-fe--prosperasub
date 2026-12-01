import { useEffect, useRef, useState } from "react";
import { PushOptIn } from "@/components/push/PushOptIn";
import { useSeo } from "@/hooks/useSeo";
import { UpsellSection } from "@/components/patterns/UpsellSection";
import { useLocation, useNavigate } from "react-router-dom";
import { useGoBack } from "@/hooks/useGoBack";
import {
  ShoppingCart, Trash2, Minus, Plus, MapPin, MessageCircle, User as UserIcon,
  Check, UtensilsCrossed, X, RefreshCw,
} from "lucide-react";
import { UserLayout } from "@/components/layout/UserLayout";
import { CheckoutStickyFooter } from "@/components/patterns/CheckoutStickyFooter";
import { CheckoutSuccessPanel } from "@/components/patterns/CheckoutSuccessPanel";
import { NotesField } from "@/components/patterns/NotesField";
import { Button } from "@/components/ui/button";
import { YdEmptyState } from "@/components/yd/YdPrimitives";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Photo } from "@/components/patterns/Photo";
import { cn } from "@/lib/utils";
import { HEADER_ACTION_CLASS } from "@/components/layout/headerAction";
import { Spinner } from "@/components/ui/spinner";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import type { PaymentMethod } from "@/components/payment/PaymentMethodSelector";
import { PayPalPanel } from "@/components/payment/PayPalPanel";
import { CryptoGatewayPanel } from "@/components/payment/CryptoGatewayPanel";
import { PayPalSubscriptionPanel } from "@/components/payment/PayPalSubscriptionPanel";
import { termLabelFor, periodNoun } from "@/lib/services/planPeriod";
import { InvoiceQrPanel } from "@/components/payment/InvoiceQrPanel";
import { useInvoicePayment } from "@/hooks/useInvoicePayment";
import { toast } from "sonner";
import { supabaseDb } from "@/integrations/supabase/client";
import { LocationPicker } from "@/components/account/SavedLocations";
import { useCart, cartLineTotal } from "@/contexts/CartContext";
import { useAuth } from "@/contexts/AuthContext";
import { usePhonePrefill } from "@/hooks/useAccountPhone";
import { phoneError } from "@/components/patterns/CustomerPhone";
import { useAuthModal } from "@/contexts/AuthModalContext";
import { useUserUuid } from "@/hooks/useUserUuid";
import { useBtcPrice } from "@/hooks/useBtcPrice";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { useResidences } from "@/hooks/useResidences";
import { useSelectedResidence } from "@/contexts/LocationContext";
import { formatUSD, centsToDollars } from "@/lib/pricing";
import { payLabel } from "@/lib/checkout/ctaLabel";
import { CheckoutCard, CheckoutLineItem, FieldRow, FieldRows, PersonalDataCard, ResumeCard, fieldInputClass } from "@/components/checkout/CheckoutBlocks";
import { PaymentMethodTiles } from "@/components/payment/PaymentMethodTiles";
import { todayHN, addDaysISO } from "@/lib/timezone";
import { DURATION_OPTIONS } from "@/lib/durations";
import { CART_SERVICES, lineTotalCents, periodLabel, quantityLabel } from "@/lib/cart/cartItem";
import { CART_TABLES, buildRows, paidPatch, needsUuidUser, isUuid } from "@/lib/cart/checkoutRows";
import { notifyProviderOfOrder } from "@/lib/orders/notifyProvider";
import { resolveCheckoutPlan, type CheckoutPlan } from "@/lib/checkout/planCheckoutModel";
import type { CartService } from "@/lib/cart/cartItem";
import { Sparkles, Waves, Package } from "lucide-react";
import { QtyStepper, TermPills } from "@/components/checkout/OrderSize";
import { orderShape, type OrderShape } from "@/lib/checkout/orderShape";
import { useQueries, useQuery } from "@tanstack/react-query";
import { publicSiteUrl } from "@/integrations/supabase/config";
import { vatCentsFor, vatLabel } from "@/lib/checkout/vat";
import { tr, trx, countNoun } from "@/lib/tr";

/** A line reads as its service at a glance, not as food-with-a-different-name. */
const SERVICE_ICON: Record<CartService, typeof UtensilsCrossed> = {
  food: UtensilsCrossed,
  cleaning: Sparkles,
  beach: Waves,
  plan: Package,
};

type Step = "cart" | "pay" | "success";

/**
 * End date for a food subscription bought through the cart.
 *
 * `weeks*7 - 1` because the period is INCLUSIVE of the start day — a 1-week
 * plan starting Monday ends the following Sunday, not the following Monday.
 * FoodPlanDetail has always done it this way (addDaysIso(start, weeks*7 - 1));
 * the cart's own `+ weeks*7` silently granted one extra delivery day per line
 * for the identical product.
 *
 * Also routed through addDaysISO: the old local-midnight → toISOString() pair
 * shifted the result a day for any browser east of UTC.
 */
function endDateFor(startISO: string, weeks: number): string {
  return addDaysISO(startISO, Math.max(weeks || 1, 1) * 7 - 1);
}

export default function Cart() {
  useSeo({ title: tr("Cart") });
  const navigate = useNavigate();
  const { items, totalCents, count, setQty, setPeriods, removeItem, clear, restore } = useCart();
  /**
   * Clearing is instant and undoable, not asked about first: the browser's own
   * confirm box was the one screen in the app that looked like someone else's.
   */
  const clearWithUndo = () => {
    const saved = items;
    clear();
    toast(tr("Cart cleared"), { action: { label: tr("Undo"), onClick: () => restore(saved) } });
  };

  /**
   * Each line's plan — so "how long" and "how many" follow THE rule
   * (lib/checkout/orderShape), exactly as the checkout does for the same plan.
   * Until a plan has loaded, the line falls back to its service's defaults.
   */
  const planIds = [...new Set(items.map((i) => i.planId))];
  const planResults = useQueries({
    queries: planIds.map((id) => ({
      queryKey: ["checkout-plan", id],
      queryFn: () => resolveCheckoutPlan(id),
      staleTime: 5 * 60_000,
    })),
  });
  const planById = new Map(planIds.map((id, i) => [id, planResults[i]?.data ?? null]));
  const shapeOf = (item: (typeof items)[number]): OrderShape => {
    const p = planById.get(item.planId);
    const base: OrderShape = p ? orderShape(p) : {
      termOptions: CART_SERVICES[item.service].periodOptions,
      periodNoun: CART_SERVICES[item.service].periodNoun,
      quantity: CART_SERVICES[item.service].allowsQuantity && CART_SERVICES[item.service].unitNoun
        ? { noun: CART_SERVICES[item.service].unitNoun as "portion" | "person", max: 20 } : null,
    };
    // A line saved before a term was dropped still shows what it holds.
    const terms = base.termOptions.length && !base.termOptions.includes(item.periods)
      ? [...base.termOptions, item.periods].sort((x, y) => x - y) : base.termOptions;
    return { ...base, termOptions: terms };
  };
  const { isAuthenticated, userData } = useAuth();
  const { openAuthModal } = useAuthModal();
  const userUuid = useUserUuid();
  const { btcPrice, convertToSats, isLoading: isPriceLoading } = useBtcPrice();
  // The crypto gateway (USDT, USDC, ETH…) is opt-in per checkout; a basket is
  // settled server-side by its payment reference like every other rail.
  const { enabled: enabledMethods, addSurchargeCents, surchargePercent } = usePaymentMethods({
    supported: ["lightning", "onchain", "crypto_gateway", "paypal"],
  });
  const maxFeePct = Math.max(0, ...enabledMethods.map((m) => surchargePercent(m)));
  const { data: residences = [] } = useResidences();
  const { residence: globalResidence } = useSelectedResidence();

  /**
   * The basket and the checkout are two screens, not one scroll.
   *
   * Everything used to live at `/cart`: the items, the delivery form and the
   * payment method, so "review what I am buying" and "pay for it" were the
   * same page and there was no way back from one to the other. They are two
   * URLs now, which also means the phone's back button walks between them.
   */
  const atCheckout = useLocation().pathname.replace(/\/$/, "").endsWith("/checkout");
  const [step, setStep] = useState<Step>("cart");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("lightning");

  // Draft-form state is persisted so a login modal that pops mid-checkout
  // doesn't wipe what the user has already typed. The key is device-local;
  // Cart is single-user per browser so no cross-user contamination risk.
  const DRAFT_KEY = "prospera_cart_checkout_draft";
  const EMPTY_FORM = {
    customer_name: "",
    customer_whatsapp: "",
    residence: "",
    delivery_address: "",
    notes: "",
  };
  const [form, setForm] = useState(() => {
    try {
      const raw = typeof window !== "undefined" ? localStorage.getItem(DRAFT_KEY) : null;
      if (raw) return { ...EMPTY_FORM, ...JSON.parse(raw) };
    } catch { /* ignore corrupt draft */ }
    return EMPTY_FORM;
  });
  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(form)); } catch { /* quota / private mode */ }
  }, [form]);

  // Prefilled from the account, editable — and it will not overwrite a number
  // restored from the saved draft above.
  usePhonePrefill(form.customer_whatsapp, (phone) =>
    setForm((f) => ({ ...f, customer_whatsapp: phone })));

  // Same guard the cleaning and food checkouts use. Without it the cart
  // accepted anything non-blank, so a provider could be handed "dwqdwqd" as
  // the number to call about a delivery.
  const [phoneErr, setPhoneErr] = useState("");
  /**
   * The contact card is collapsed by default and opens itself while something
   * required is missing — the same rule as the single-plan checkout, so the two
   * screens behave identically.
   */
  const [detailsOpen, setDetailsOpen] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isPaid, setIsPaid] = useState(false);
  const createdRef = useRef(false);
  /** batch_id of the rows reserved before payment, so we can flip them to paid. */
  const pendingBatchRef = useRef<string | null>(null);

  // Unified Lightning + on-chain invoice generation + polling.
  const inv = useInvoicePayment({
    // Reserve the rows BEFORE the customer pays. Previously the only insert
    // happened after confirmation, so a failure there (RLS, network, a closed
    // tab) meant money taken and no subscription anywhere — with no
    // payment_reference for the reconcile cron to find either. Every other
    // checkout reserves first; the cart and cars were the two that didn't.
    onInvoiceReady: (paymentRef) => { reserveRecords(paymentRef); },
    onPaid: (paymentRef) => { onPaidComplete(paymentRef); },
  });

  // Prefill name + global residence once known.
  useEffect(() => {
    setForm((f) => ({
      ...f,
      customer_name: f.customer_name || userData?.name || userData?.display_name || "",
      residence: f.residence || globalResidence || "",
    }));
  }, [userData, globalResidence]);

  /**
   * PayPal renews a subscription by itself, but one PayPal subscription pays
   * for one row — so the cart offers it only for a single line of one unit
   * that is not a one-off. The plan is resolved up front because "one-off"
   * and the period are what the plan says, not what the cart line carries.
   */
  const soleItem = items.length === 1 && items[0].qty === 1 ? items[0] : null;
  const [solePlan, setSolePlan] = useState<CheckoutPlan | null>(null);
  useEffect(() => {
    let cancelled = false;
    setSolePlan(null);
    if (soleItem) void resolveCheckoutPlan(soleItem.planId).then((p) => { if (!cancelled) setSolePlan(p ?? null); });
    return () => { cancelled = true; };
  }, [soleItem?.planId]);
  const autoRenewEligible = !!soleItem && !!solePlan && !solePlan.oneTime;
  const [autoRenew, setAutoRenew] = useState(true);
  const subscribeWithPayPal = paymentMethod === "paypal" && autoRenewEligible && autoRenew;
  const renewTerm = soleItem && solePlan
    ? (soleItem.periods > 1 ? termLabelFor(solePlan.period, soleItem.periods) : periodNoun(solePlan.period) || "period")
    : "period";
  /** Ids of the rows reserved before payment — the PayPal subscription pays for exactly one. */
  const reservedIdsRef = useRef<string[]>([]);

  /**
   * VAT per line — each business's own rate (providers.vat_pct), read with the
   * plan the line buys. Added on top of the goods, before the payment fee.
   */
  const cartPlanIds = [...new Set(items.map((i) => i.planId))].sort();
  const vatRatesQ = useQuery({
    queryKey: ["cart-vat-rates", cartPlanIds],
    enabled: cartPlanIds.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const rates: Record<string, number> = {};
      await Promise.all(cartPlanIds.map(async (id) => {
        const p = await resolveCheckoutPlan(id);
        rates[id] = p?.vatPct ?? 0;
      }));
      return rates;
    },
  });
  const lineVatCents = (item: (typeof items)[number]) => vatCentsFor(cartLineTotal(item), vatRatesQ.data?.[item.planId] ?? 0);
  const vatTotalCents = items.reduce((sum, item) => sum + lineVatCents(item), 0);
  /** What a rate would show as, when every taxed line shares one. */
  const vatRates = [...new Set(items.map((i) => vatRatesQ.data?.[i.planId] ?? 0).filter((r) => r > 0))];
  const payableCents = totalCents + vatTotalCents;
  const effectiveTotalCents = addSurchargeCents(payableCents, paymentMethod);
  const feePct = surchargePercent(paymentMethod);
  const totalUsd = centsToDollars(effectiveTotalCents);
  const estimatedSats = convertToSats(totalUsd);
  // A universal-plan line lands in the one table whose user_id is a uuid —
  // see needsUuidUser. Everything else accepts the raw auth id.
  const userIdForRows = userUuid ?? userData?.id ?? "";
  const missingUuid = items.some((i) => needsUuidUser(i.service)) && !isUuid(userIdForRows);

  const formValid =
    form.customer_name.trim()
    && !phoneError(form.customer_whatsapp)
    && form.delivery_address.trim()
    && !missingUuid;

  /** What the Personal data card reports, and what makes it open itself. */
  const missingDetails = !form.customer_name.trim()
    || !form.customer_whatsapp.trim()
    || !form.delivery_address.trim();
  useEffect(() => { if (missingDetails) setDetailsOpen(true); }, [missingDetails]);


  // ─── Create every line's rows after a single payment ──────────────────────
  /**
   * A basket can now hold four services, and each keeps its own table. The
   * shapes live in lib/cart/checkoutRows; this only decides how much of the
   * payment-method fee each line carries and writes the groups.
   */
  /**
   * Minted before payment, not during it: the notification that goes out when
   * the money lands has to be able to name the order, and it is composed at
   * invoice time. Previously it said "Booking ID: Not created yet" because
   * this id did not exist yet.
   */
  const batchIdRef = useRef<string | null>(null);
  const newBatchId = () =>
    (crypto as any).randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;

  /**
   * Every line's plan, checked to be on sale and buyable from a basket.
   *
   * Run BEFORE an invoice exists. It used to run only inside createRecords —
   * first at invoice time, where a refusal was swallowed, then again after the
   * money landed, where it threw: the customer paid and was told no.
   */
  const plansRef = useRef<Map<string, CheckoutPlan> | null>(null);
  const resolveCartPlans = async (): Promise<Map<string, CheckoutPlan>> => {
    const plans = new Map<string, CheckoutPlan>();
    for (const item of items) {
      if (plans.has(item.planId)) continue;
      const resolved = await resolveCheckoutPlan(item.planId);
      if (!resolved || resolved.status !== "active" || !resolved.providerActive) {
        throw new Error(tr("\"{planName}\" is no longer on sale — remove it from the cart to continue.", { planName: item.planName }));
      }
      // The cart has no address step: a delivery-only offer is bought from its
      // own page, where the pin and the zone's price are chosen. ("Pickup or
      // delivery" offers go through the cart as pickup.)
      if (resolved.delivery.mode === "delivery") {
        throw new Error(tr("\"{planName}\" is delivered — buy it from its own page so we know where to bring it.", { planName: item.planName }));
      }
      plans.set(item.planId, resolved);
    }
    return plans;
  };

  const createRecords = async (paymentRef: string, pending = false) => {
    const today = todayHN();
    const batchId = batchIdRef.current ?? newBatchId();

    // The fee is charged once on the cart total but stored per row, so spread
    // it in proportion to each line's price and put the rounding remainder on
    // the last line — the rows then sum to the fee actually charged.
    const totalSurchargeCents = effectiveTotalCents - payableCents;
    let surchargeAssigned = 0;

    // Resolve every line's plan first: the row builder needs what the plan
    // says about itself (how many visits a period includes, what the customer
    // picked inside it) and that is a query, not a lookup.
    const plans = plansRef.current ?? await resolveCartPlans();

    const byTable = new Map<string, any[]>();
    items.forEach((item, index) => {
      const lineBase = cartLineTotal(item);
      const isLast = index === items.length - 1;
      const lineSurcharge = isLast
        ? totalSurchargeCents - surchargeAssigned
        : (totalCents > 0 ? Math.round((totalSurchargeCents * lineBase) / totalCents) : 0);
      surchargeAssigned += lineSurcharge;

      const rows = buildRows(item, plans.get(item.planId)!, {
        userId: userIdForRows,
        today,
        batchId,
        paid: !pending,
        paymentMethod: paymentMethod,
        paymentReference: paymentRef || null,
        customerName: form.customer_name.trim(),
        customerWhatsapp: form.customer_whatsapp.trim(),
        customerEmail: userData?.email ?? null,
        residence: form.residence.trim() || null,
        address: form.delivery_address.trim() || null,
        notes: form.notes.trim() || null,
        surchargeCents: lineSurcharge,
        vatCents: lineVatCents(item),
      });

      const table = CART_TABLES[item.service];
      byTable.set(table, [...(byTable.get(table) ?? []), ...rows]);
    });

    reservedIdsRef.current = [];
    for (const [table, rows] of byTable) {
      // `.select("id")` so each new order can be announced to the business
      // that has to fulfil it — a bare insert returns nothing to name.
      const { data, error } = await supabaseDb.from(table).insert(rows).select("id");
      if (error) throw error;
      (data ?? []).forEach((r: { id?: string }) => { if (r?.id) reservedIdsRef.current.push(r.id); });
      (data ?? []).forEach((r: { id?: string }) =>
        void notifyProviderOfOrder(table as any, r?.id));
    }
    return batchId;
  };

  /**
   * Write the basket as pending rows the moment the invoice exists. Best-effort:
   * a failure here must not block the customer from paying, but it does mean we
   * fall back to the old insert-after-payment path in `onPaidComplete`.
   */
  const reserveRecords = async (paymentRef: string) => {
    if (createdRef.current) return;
    // Already reserved (a second invoice after the first expired): point the
    // rows at the new reference, or the reconcile cron keeps checking the
    // dead one.
    if (pendingBatchRef.current) {
      if (!paymentRef) return;
      const services = Array.from(new Set(items.map((i) => i.service)));
      for (const service of services) {
        await supabaseDb.from(CART_TABLES[service])
          .update({ payment_reference: paymentRef, payment_method: paymentMethod })
          .eq("batch_id", pendingBatchRef.current);
      }
      return;
    }
    try {
      pendingBatchRef.current = await createRecords(paymentRef, true);
    } catch (e) {
      console.error("Cart: could not reserve pending rows", e);
      pendingBatchRef.current = null;
    }
  };

  const onPaidComplete = async (paymentRef: string, pending = false) => {
    if (createdRef.current) return;
    createdRef.current = true;
    try {
      if (pendingBatchRef.current) {
        // Rows already exist — promote them rather than inserting a second set.
        // Every table the basket touched, because a batch now spans services
        // and each marks "paid" with its own column names.
        const services = Array.from(new Set(items.map((i) => i.service)));
        for (const service of services) {
          const { error } = await supabaseDb
            .from(CART_TABLES[service])
            .update(paidPatch(service, paymentRef))
            .eq("batch_id", pendingBatchRef.current);
          if (error) throw error;
        }
      } else {
        await createRecords(paymentRef, pending);
      }
      setIsPaid(true);
      clear();
      // Cart succeeded — draft has served its purpose, wipe so a fresh cart
      // starts with clean fields (name prefill still runs via useEffect).
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
      setForm(EMPTY_FORM);
      setStep("success");
    } catch (e: any) {
      createdRef.current = false;
      toast.error(e?.message || tr("Could not create your orders"));
    }
  };

  /** The sticky bar and BottomNav share the bottom strip — never both. */
  const showStickyCheckout = step === "cart" && items.length > 0;
  const showBasketOnly = step === "cart" && !atCheckout;

  /**
   * What this basket actually is, for the payment notification.
   *
   * It used to be the literal string "Food Cart" with no email, no plan and no
   * duration — a leftover from when only food could be added. A $79 cleaning
   * order therefore arrived announced as food, and whoever read it had to go
   * digging. A basket knows all of this about itself.
   */
  const basketMeta = () => {
    const services = [...new Set(items.map((i) => CART_SERVICES[i.service]?.label ?? i.service))];
    const lines = items.map((i) => `${i.planName}${i.qty > 1 ? ` ×${i.qty}` : ""}`);
    const durations = [...new Set(items.map((i) =>
      countNoun(i.periods, CART_SERVICES[i.service]?.periodNoun ?? "period")))];
    return {
      service_name: services.join(" + ") || "Cart",
      client_name: form.customer_name.trim(),
      client_email: userData?.email ?? undefined,
      client_phone: form.customer_whatsapp.trim(),
      plan_name: lines.join(", "),
      duration: durations.join(" · "),
      booking_id: batchIdRef.current ?? undefined,
      selected_date_time: todayHN(),
      admin_url: `${publicSiteUrl()}/admin/marketplace/subscriptions`,
    };
  };

  const startCheckout = async () => {
    if (!isAuthenticated) { openAuthModal("login", "/cart"); return; }
    if (!formValid || items.length === 0) return;
    setIsGenerating(true);
    try {
      plansRef.current = await resolveCartPlans();
      // The total on screen must be the one charged: VAT shown from a rate
      // that has not loaded, or has since changed, would charge one figure and
      // stamp another on the order.
      const stale = [...plansRef.current].some(([id, p]) => (vatRatesQ.data?.[id] ?? -1) !== (p.vatPct ?? 0));
      if (stale) {
        await vatRatesQ.refetch();
        toast.error(tr("Prices were just updated — check the total and try again."));
        return;
      }
    } catch (e: any) {
      toast.error(e?.message || tr("Something in your cart can't be bought right now."));
      return;
    } finally {
      setIsGenerating(false);
    }
    createdRef.current = false;
    // One batch per basket attempt: a retried invoice reuses the rows already
    // reserved instead of writing a second pending set.
    if (!pendingBatchRef.current) batchIdRef.current = newBatchId();
    const description = (count > 1 ? tr("{join} — {count} items — {totalCents}", { join: [...new Set(items.map((i) => CART_SERVICES[i.service]?.label ?? i.service))].join(" + "), count, totalCents: formatUSD(totalCents) }) : tr("{join} — {count} item — {totalCents}", { join: [...new Set(items.map((i) => CART_SERVICES[i.service]?.label ?? i.service))].join(" + "), count, totalCents: formatUSD(totalCents) }));

    if (paymentMethod === "paypal") {
      // A PayPal subscription is opened for a row that already exists, so the
      // basket is reserved first — the one-off button writes after capture.
      if (subscribeWithPayPal) {
        setIsGenerating(true);
        try {
          await reserveRecords("");
        } finally {
          setIsGenerating(false);
        }
        if (!pendingBatchRef.current) { toast.error(tr("Could not prepare your subscription — try again.")); return; }
      }
      setStep("pay");
      return;
    }

    // The coin picker raises its own invoice; the basket is reserved when it does.
    if (paymentMethod === "crypto_gateway") {
      setStep("pay");
      return;
    }

    if (!btcPrice) { toast.error(tr("BTC price not loaded yet.")); return; }
    const sats = convertToSats(totalUsd);
    if (sats <= 0) { toast.error(tr("Unable to calculate payment amount.")); return; }

    setIsGenerating(true);
    setStep("pay");
    try {
      const ok = await inv.start({
        method: paymentMethod === "onchain" ? "onchain" : "lightning",
        amountCents: effectiveTotalCents,
        amountSats: sats,
        description,
        context: "cart",
        externalId: `cart-${batchIdRef.current}-${Date.now()}`.slice(0, 100),
        meta: basketMeta(),
      });
      if (!ok) setStep("cart");
    } finally {
      setIsGenerating(false);
    }
  };

  const backToCart = () => {
    inv.reset();
    setStep("cart");
  };

  // Built once, placed twice: in the flow on a phone, in the sticky right
  // column on a laptop.
  const resume = (
    <ResumeCard
                  goodsCents={totalCents}
                  feeCents={Math.max(0, effectiveTotalCents - payableCents)}
                  feeLabel={feePct > 0 ? tr("Fee · {feePct}%", { feePct }) : tr("Fee")}
                  totalCents={effectiveTotalCents}
                  extra={[
                    { label: tr("Items"), value: String(count) },
                    ...(vatTotalCents > 0
                      ? [{ label: vatRates.length === 1 ? vatLabel(vatRates[0]) : "VAT", value: formatUSD(vatTotalCents) }]
                      : []),
                  ]}
                />
  );
  const payBlock = (
    <>
          {enabledMethods.length === 0 && (
            <p className="mb-2 rounded-xl bg-attention/10 px-3 py-2 text-center text-xs text-attention">{tr("Payments are temporarily unavailable. Try again in a few minutes.")}</p>
          )}
          <Button size="lg" className="w-full rounded-radius-md font-semibold tracking-[-0.02em]"
            onClick={startCheckout}
            disabled={
              !formValid ||
              isGenerating ||
              enabledMethods.length === 0 ||
              !enabledMethods.includes(paymentMethod) ||
              ((paymentMethod === "lightning" || paymentMethod === "onchain") && (isPriceLoading || !btcPrice))
            }>
            {isGenerating ? (
              <><Spinner size="sm" className="mr-2" />{" "}{tr("Starting…")}</>
            ) : !isAuthenticated ? (
              tr("Log in to checkout")
            ) : (
              // Same words as every other pay button. The rail is picked right
              // above this; spelling it out here gave one action four names.
              payLabel(effectiveTotalCents)
            )}
          </Button>
          {!formValid && (
            <p className="mt-1.5 flex items-center justify-center gap-1 text-center text-[11px] text-muted-foreground">
              <Check className="h-3 w-3" />
              {missingUuid
                // Rare, and worth saying out loud rather than a dead button:
                // one of the lines needs the account fully set up.
                ? tr("We're still setting up your account — reload in a moment")
                : tr("Fill name, WhatsApp and delivery address to continue")}
            </p>
          )}
    </>
  );

  // ─── Render ────────────────────────────────────────────────────────────────
  return (
    // The Decision frame every checkout uses (UserLayout without the tab bar),
    // instead of the two headers composed by hand over a guessed pb-28. Guests
    // may look at their basket; the pay step asks them to sign in.
    <UserLayout
      title={atCheckout ? tr("Checkout") : tr("Cart")} showBackButton desktopBack={false} backTo="/discovery" allowGuest showBottomNav={false}
      // The basket asks for its own address, so the header's location row was
      // a second, different address above it. Clear sits where the title bar
      // keeps a page's one action, instead of a pill as big as the heading.
      noLocation
      headerAction={showBasketOnly && items.length > 0 ? (
        <button type="button" aria-label={tr("Clear cart")} className={HEADER_ACTION_CLASS}
          onClick={clearWithUndo}>
          <Trash2 className="h-5 w-5" strokeWidth={1.75} />
        </button>
      ) : undefined}
    >
      <div className={atCheckout
        ? "mx-auto max-w-xl pt-1 pb-[calc(var(--checkout-footer-h,180px)+16px)] md:max-w-5xl md:px-4 md:py-space-6"
        // The sticky Pay bar covered the end of the Total card.
        : cn("app-container space-y-5 py-space-4 md:py-space-6", showStickyCheckout && "pb-[calc(var(--checkout-footer-h,120px)+16px)] md:pb-space-6")}>
        {step === "success" ? (
          <CheckoutSuccessPanel
            icon={ShoppingCart}
            eyebrow={tr("Payment received")}
            amount={<>−{formatUSD(effectiveTotalCents)}</>}
            subtitle={
              <>{count > 1 ? tr("{count} items confirmed. Find them in My subscriptions.", { count }) : tr("{count} item confirmed. Find it in My subscriptions.", { count })}</>
            }
            ctaLabel={tr("Go to My subscriptions")}
            onCta={() => navigate("/my-subscriptions")}
            secondary={{ label: tr("Order more"), onClick: () => navigate("/discovery") }}
          />
        ) : null}
        {step === "success" && <PushOptIn className="mt-4" />}
        {step === "success" ? null : items.length === 0 ? (
          // The one empty-state component, and neutral words — the cart takes
          // any service's plans now, so it must not send everyone to the
          // restaurant.
          <>
            <YdEmptyState
              icon={ShoppingCart}
              title={tr("Your cart is empty")}
              subtitle={tr("Add plans from any service and pay for them together.")}
              action={<Button onClick={() => navigate("/discovery")}>{tr("Browse services")}</Button>}
            />
            {/* The moment someone doesn't know what to take: what others take. */}
            <UpsellSection
              title={tr("Popular on EverySub")}
              placement="cart"
              limit={6}
              gridClassName="md:grid-cols-2 lg:grid-cols-3"
            />
          </>
        ) : (
          <>
            {/* The basket, laid out like a shop's: the heading and "Clear cart",
                the lines on the left (photo, name, price — the quantity on the
                right), and the total with the one button on the right, held
                in view. The checkout step keeps its own compact list. */}
            {!atCheckout && (
              <>
                {/* A laptop has no title bar; on a phone the header already says Cart. */}
                <div className="hidden items-end justify-between gap-4 md:flex">
                  <h1 className="text-3xl font-semibold tracking-tight md:text-5xl">{tr("Your cart")}</h1>
                  <Button
                    variant="secondary" size="sm" className="gap-1.5"
                    onClick={clearWithUndo}
                  >
                    <Trash2 className="h-4 w-4" />{" "}{tr("Clear cart")}</Button>
                </div>

                <div className="md:grid md:grid-cols-[minmax(0,1fr)_380px] md:items-start md:gap-8">
                  <div className="min-w-0 space-y-5">
                  <section className="divide-y divide-border/60 rounded-radius-lg bg-card px-4">
                    {items.map((item) => {
                      const shape = shapeOf(item);
                      const Icon = SERVICE_ICON[item.service];
                      const per = shape.periodNoun;
                      return (
                        <div key={item.key} className="flex gap-4 py-4">
                          <Photo
                            src={planById.get(item.planId)?.image}
                            alt={item.planName}
                            icon={Icon}
                            className="h-14 w-14 shrink-0 rounded-radius-md object-cover md:h-20 md:w-20"
                          />
                          <div className="min-w-0 flex-1 space-y-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="line-clamp-2 text-title font-semibold leading-tight text-foreground">{item.planName}</p>
                                <p className="mt-0.5 truncate text-meta text-muted-foreground">{item.providerName}</p>
                                <p className="mt-0.5 text-body text-muted-foreground">
                                  <span className="font-semibold tabular-nums text-foreground">{formatUSD(item.unitPriceCents)}</span>
                                  {shape.quantity ? ` / ${shape.quantity.noun}` : ""}{per ? ` / ${per}` : ""}
                                </p>
                              </div>
                              {shape.quantity ? (
                                <QtyStepper value={item.qty} noun={shape.quantity.noun} max={shape.quantity.max} onChange={(n) => setQty(item.key, n)} />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => removeItem(item.key)}
                                  aria-label={tr("Remove")}
                                  className="-mr-2 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-inset hover:text-foreground"
                                >
                                  <X className="h-5 w-5" />
                                </button>
                              )}
                            </div>
                            <TermPills options={shape.termOptions} value={item.periods} noun={per} onChange={(n) => setPeriods(item.key, n)} />
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-meta text-muted-foreground">
                                {per ? countNoun(item.periods, per) : tr("Total")}
                                {item.qty > 1 && shape.quantity ? ` · ${item.qty} ${shape.quantity.noun === "person" ? "people" : `${shape.quantity.noun}s`}` : ""}
                              </span>
                              <span className="text-title font-semibold tabular-nums text-foreground">{formatUSD(cartLineTotal(item))}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </section>

                  {/* Here and not on the pay step: while the basket is still
                      being decided. Each pick lands in the list above. */}
                  <UpsellSection title={tr("You may also need")} placement="cart" className="px-4 md:px-0" />
                  </div>

                  {/* The total, held in view on a laptop. */}
                  <aside className="mt-1 space-y-4 rounded-radius-lg bg-card p-5 md:sticky md:top-24 md:mt-0">
                    <div>
                      <h2 className="text-heading font-semibold text-foreground">{tr("Total")}</h2>
                      <p className="text-body text-muted-foreground">{count === 1 ? trx("{count} item", { count }) : trx("{count} items", { count })}{" "}{tr("· paid together")}</p>
                    </div>
                    <div className="space-y-2 border-t border-border/60 pt-4 text-body">
                      {items.map((item) => (
                        <div key={item.key} className="flex justify-between gap-3 text-muted-foreground">
                          <span className="truncate">{item.planName}{item.qty > 1 ? ` × ${item.qty}` : ""}</span>
                          <span className="shrink-0 tabular-nums">{formatUSD(cartLineTotal(item))}</span>
                        </div>
                      ))}
                      {vatTotalCents > 0 && (
                        <div className="flex justify-between text-muted-foreground">
                          <span>{vatRates.length === 1 ? vatLabel(vatRates[0]) : "VAT"}</span>
                          <span className="shrink-0 tabular-nums">{formatUSD(vatTotalCents)}</span>
                        </div>
                      )}
                      {maxFeePct > 0 && (
                        <div className="flex justify-between text-muted-foreground">
                          <span>{tr("Payment fee")}</span>
                          <span className="shrink-0">{trx("up to {maxFeePct}%, by method", { maxFeePct })}</span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between border-t border-border/60 pt-4">
                      {/* Not "To pay" while a fee can still be added on top: the
                          number would be a promise the next step breaks. */}
                      <span className="text-title font-semibold text-foreground">{maxFeePct > 0 ? tr("Subtotal") : tr("To pay")}</span>
                      <span className="text-3xl font-semibold tabular-nums tracking-tight text-foreground">{formatUSD(payableCents)}</span>
                    </div>
                    <Button size="lg" className="hidden w-full font-semibold md:flex"
                      onClick={() => isAuthenticated ? navigate("/cart/checkout") : openAuthModal("login", "/cart/checkout")}>
                      {isAuthenticated ? tr("Continue to checkout") : tr("Log in to checkout")}
                    </Button>
                  </aside>
                </div>
              </>
            )}

            {atCheckout && (
              <div className="md:grid md:grid-cols-[minmax(0,1fr)_380px] md:items-start md:gap-8">
              <div className="min-w-0 space-y-1">
            {items.map((item) => (
                <CheckoutLineItem
                  key={item.key}
                  title={item.planName}
                  description={(() => {
                    const sh = shapeOf(item);
                    const term = sh.periodNoun ? countNoun(item.periods, sh.periodNoun) : null;
                    const qty = sh.quantity && item.qty > 1 ? `${item.qty} ${sh.quantity.noun === "person" ? "people" : "portions"}` : null;
                    return [item.providerName, term, qty].filter(Boolean).join(" · ");
                  })()}
                  priceCents={cartLineTotal(item)}
                  quantity={item.qty}
                  image={planById.get(item.planId)?.image}
                />
              ))}

            {step === "cart" && (
              <>
                {/* Delivery details — mobile-first pattern: one card, rows
                    separated by divide-y, borderless inputs. Icon + label
                    left, input value fills the right. Matches iOS Settings /
                    Yandex Lavka form aesthetic. */}
                <PersonalDataCard
                  name={form.customer_name || null}
                  lines={[userData?.email, form.customer_whatsapp, form.residence, form.delivery_address]}
                  open={detailsOpen}
                  onEdit={() => setDetailsOpen((o) => !o)}
                  incomplete={missingDetails}
                >
                  <FieldRows>
                    <FieldRow label={tr("Full name")} required htmlFor="cart-name">
                      <input
                        id="cart-name"
                        value={form.customer_name}
                        onChange={(e) => setForm((f) => ({ ...f, customer_name: e.target.value }))}
                        placeholder={tr("Your full name")}
                        autoComplete="name"
                        className={fieldInputClass}
                      />
                    </FieldRow>

                    <FieldRow label={tr("WhatsApp")} required htmlFor="cart-phone">
                      <input
                        id="cart-phone"
                        type="tel"
                        inputMode="tel"
                        value={form.customer_whatsapp}
                        onChange={(e) => {
                          setForm((f) => ({ ...f, customer_whatsapp: e.target.value }));
                          if (phoneErr) setPhoneErr("");
                        }}
                        onBlur={() => setPhoneErr(form.customer_whatsapp.trim() ? (phoneError(form.customer_whatsapp) ?? "") : "")}
                        autoComplete="tel"
                        placeholder="+504 1234 5678"
                        className={cn(fieldInputClass, phoneErr && "ring-2 ring-destructive/70")}
                      />
                      {phoneErr && <p className="text-meta text-destructive">{phoneErr}</p>}
                    </FieldRow>

                    {residences.length > 0 && (
                      <FieldRow label={tr("Residence")}>
                        <Select value={form.residence || "_none"} onValueChange={(v) => setForm((f) => ({ ...f, residence: v === "_none" ? "" : v }))}>
                          <SelectTrigger><SelectValue placeholder={tr("Other / not listed")} /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="_none">{tr("Other / not listed")}</SelectItem>
                            {residences.map((r) => <SelectItem key={r.id} value={r.name}>{r.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </FieldRow>
                    )}

                    <FieldRow label={tr("Delivery address")} required htmlFor="cart-address">
                      <div className="space-y-1.5">
                        <LocationPicker
                          userId={userData?.id}
                          value={form.delivery_address}
                          onPick={(line) => setForm((f) => ({ ...f, delivery_address: line }))}
                        />
                        <Textarea
                          id="cart-address"
                          value={form.delivery_address}
                          onChange={(e) => setForm((f) => ({ ...f, delivery_address: e.target.value }))}
                          rows={2}
                          placeholder={tr("Apartment / unit, building, street…")}
                          className="min-h-[72px] resize-none"
                        />
                      </div>
                    </FieldRow>

                    <NotesField
                      value={form.notes}
                      onChange={(next) => setForm((f) => ({ ...f, notes: next }))}
                      label={tr("Notes")}
                      title={tr("Comment")}
                      description={tr("Allergies, preferences, anything the kitchen should know.")}
                      placeholder={tr("What should we know?")}
                    />
                  </FieldRows>
                </PersonalDataCard>

                {/* The design's order: what you bought, who you are, what it
                    costs, how you pay. The total belongs after the details it
                    can still change — an address can add a delivery fee. */}
                <div className="md:hidden">{resume}</div>

                <CheckoutCard title={tr("Payment method")}>
                  <PaymentMethodTiles value={paymentMethod} onChange={setPaymentMethod} available={enabledMethods} />

                  {/* Said before the PayPal step, not on it: choosing PayPal
                      here means the plan renews by itself, and that should
                      never be news on the button that charges. */}
                  {paymentMethod === "paypal" && autoRenewEligible && (
                    <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-radius-sm bg-inset px-3 py-2.5 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-primary"
                        checked={autoRenew}
                        onChange={(e) => setAutoRenew(e.target.checked)}
                      />
                      <span>
                        <span className="flex items-center gap-1.5 font-medium text-foreground">
                          <RefreshCw className="h-3.5 w-3.5 text-primary" />{trx("Renew automatically every {renewTerm}", { renewTerm })}</span>
                        <span className="block text-muted-foreground">{trx("With PayPal this renews by itself: {effectiveTotalCents} every {renewTerm} until you cancel — any time, from My subscriptions or your PayPal account. Untick to pay once.", { effectiveTotalCents: formatUSD(effectiveTotalCents), renewTerm })}</span>
                      </span>
                    </label>
                  )}
                </CheckoutCard>
              </>
            )}

            {/* Payment panels */}
            {step === "pay" && subscribeWithPayPal && (
              <PayPalSubscriptionPanel
                service={soleItem!.service}
                getRowId={() => (reservedIdsRef.current.length === 1 ? reservedIdsRef.current[0] : null)}
                onPaid={(id: string) => onPaidComplete(id)}
              />
            )}
            {step === "pay" && paymentMethod === "paypal" && !subscribeWithPayPal && (
              <PayPalPanel
                totalCents={effectiveTotalCents}
                onPaid={(cap) => onPaidComplete(cap)}
                // The same basket the other rails announce. Without it the
                // admin's "payment received" said Not provided five times.
                orderMeta={basketMeta()}
              />
            )}
            {step === "pay" && paymentMethod === "crypto_gateway" && (
              <CryptoGatewayPanel
                totalCents={effectiveTotalCents}
                meta={{
                  description: `${basketMeta().service_name} — ${formatUSD(totalCents)}`,
                  context: "cart",
                  ...basketMeta(),
                }}
                isPaid={isPaid}
                successLabel={tr("Creating your orders…")}
                // Same as the Bitcoin rails: rows carry the reference before the
                // customer pays, so a closed tab is still settled by the webhook.
                onInvoiceReady={(id) => { void reserveRecords(id); }}
                onPaid={(id) => { void onPaidComplete(id); }}
              />
            )}
            {step === "pay" && (inv.state.invoice || inv.state.address) && (
              <InvoiceQrPanel
                mode={inv.state.invoice ? "lightning" : "onchain"}
                invoice={inv.state.invoice}
                address={inv.state.address}
                uri={inv.state.uri}
                sats={inv.state.sats ?? 0}
                totalCents={effectiveTotalCents}
                isPaid={isPaid}
                isExpired={inv.state.isExpired}
                onRetry={() => { inv.reset(); void startCheckout(); }}
                successLabel={tr("Creating your orders…")}
              />
            )}

            {step === "pay" && !isPaid && (
              <Button variant="ghost" className="w-full" onClick={backToCart}>{tr("Change payment method")}</Button>
            )}
              </div>

              {/* The total and the button, held in view while the form scrolls. */}
              <aside className="hidden space-y-1 md:sticky md:top-24 md:block">
                {resume}
                {step === "cart" && <div className="rounded-radius-lg bg-card p-4">{payBlock}</div>}
              </aside>
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky checkout bar */}
      {showStickyCheckout && (
        <div className="md:hidden">
        <CheckoutStickyFooter>
          {showBasketOnly && enabledMethods.length === 0 && (
            <p className="mb-2 rounded-xl bg-attention/10 px-3 py-2 text-center text-xs text-attention">{tr("Payments are temporarily unavailable. Try again in a few minutes.")}</p>
          )}
          {showBasketOnly ? (
            <Button size="lg" className="w-full rounded-radius-md font-semibold tracking-[-0.02em]"
              onClick={() => isAuthenticated ? navigate("/cart/checkout") : openAuthModal("login", "/cart/checkout")}>
              {isAuthenticated ? tr("Continue to checkout · {payableCents}", { payableCents: formatUSD(payableCents) }) : tr("Log in to checkout")}
            </Button>
          ) : payBlock}
        </CheckoutStickyFooter>
        </div>
      )}

      {/* The sticky checkout bar and the bottom nav occupy the same strip, so
          only one may render, and which one must not depend on how many
          things are in the basket: the tab bar used to appear on an empty cart
          and vanish the moment you added a plan, on the same URL. A cart is a
          decision surface (PAGE_TYPES §5) — out is the back arrow, or the
          empty state's own "Browse services" button. */}
    </UserLayout>
  );
}
