import { useState, useEffect, useRef } from "react";
import { quoteLabel, prepayPctFor, useActiveDiscounts, type DiscountQuote } from "@/lib/discounts";
import { useSeo } from "@/hooks/useSeo";
import { useTrackFunnel } from "@/lib/funnel";
import { gaItem, trackEvent } from "@/lib/analytics/ga";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { CheckoutStickyFooter } from "@/components/patterns/CheckoutStickyFooter";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle2, Gift, RefreshCw, Wallet, CalendarDays, Sparkles, MapPin, MessageCircle, Footprints, ChevronRight } from "lucide-react";
import { AddressMapDialog } from "@/components/location/AddressMapDialog";
import { useLocationControl } from "@/contexts/LocationContext";
import type { DeliveryAddress } from "@/lib/geo/places";
import {
  DELIVERY_REFUSALS, SERVICE_MODES, needsPin, orderedModes, quoteFor, quoteLine, useDeliveryZones, useProviderZones,
  type DeliveryQuote, type ServiceMode,
} from "@/lib/delivery/zones";
import { CheckoutSuccessPanel } from "@/components/patterns/CheckoutSuccessPanel";
import { HowItWorksSection } from "@/components/howItWorks/HowItWorksSection";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabaseDb } from "@/integrations/supabase/client";
import { notifyProviderOfOrder } from "@/lib/orders/notifyProvider";
import { useAuth } from "@/contexts/AuthContext";
import { useUserUuid } from "@/hooks/useUserUuid";
import { toast } from "sonner";
import { format } from "date-fns";
import { nowHN } from "@/lib/timezone";
import { UserLayout } from "@/components/layout/UserLayout";
import { useBtcPrice } from "@/hooks/useBtcPrice";
import { formatUSD, centsToDollars } from "@/lib/pricing";
import { useBonusBalance } from "@/hooks/useBonusBalance";
import { useBonusRules } from "@/hooks/useBonusRules";
import { bonusEarnCents, bonusSpendCents } from "@/lib/discounts";
import { Switch } from "@/components/ui/switch";
import { NotesField } from "@/components/patterns/NotesField";
import { phoneError } from "@/components/patterns/CustomerPhone";
import { usePhonePrefill } from "@/hooks/useAccountPhone";
import type { PaymentMethod } from "@/components/payment/PaymentMethodSelector";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { PayPalPanel } from "@/components/payment/PayPalPanel";
import { PayPalSubscriptionPanel } from "@/components/payment/PayPalSubscriptionPanel";
import { InvoiceQrPanel } from "@/components/payment/InvoiceQrPanel";
import { Spinner } from "@/components/ui/spinner";
import { CryptoGatewayPanel } from "@/components/payment/CryptoGatewayPanel";
import { BankTransferPanel, orderCodeFor } from "@/components/payment/BankTransferPanel";
import { LempiraHint } from "@/components/payment/LempiraHint";
import { notifyManualPayment } from "@/lib/payments/manualPayment";
import { PushOptIn } from "@/components/push/PushOptIn";
import { attachPaymentReference } from "@/lib/payments/pendingReference";
import { useInvoicePayment } from "@/hooks/useInvoicePayment";
import { serviceListingHref, serviceSlug } from "@/lib/services/serviceUrls";
import { termLabel, termLabelFor, includedLabel, periodNoun, paypalCanRenew } from "@/lib/services/planPeriod";
import { resolveCheckoutPlan, totalFor } from "@/lib/checkout/planCheckoutModel";
import { OrderSize } from "@/components/checkout/OrderSize";
import { orderShape } from "@/lib/checkout/orderShape";
import { cn } from "@/lib/utils";
import { buildSubscriptionWrite, endDateOf } from "@/lib/checkout/subscriptionWriter";
import { payLabel } from "@/lib/checkout/ctaLabel";
import {
  CheckoutCard, CheckoutLineItem, FieldRow, FieldRows, PersonalDataCard, ResumeCard, fieldInputClass,
} from "@/components/checkout/CheckoutBlocks";
import { PaymentMethodTiles } from "@/components/payment/PaymentMethodTiles";
import { fetchRenewalSubject, renewalEndpoint, renewalWindow } from "@/lib/checkout/renewal";
import { accountApi } from "@/integrations/supabase/client";
import { Skeleton } from "@/components/patterns/Skeleton";
import { publicSiteUrl } from "@/integrations/supabase/config";
import { vatCentsFor, vatLabel } from "@/lib/checkout/vat";
import { tr, trx, dfLocale } from "@/lib/tr";

/**
 * Checkout for a plan in the universal `provider_plans` table.
 *
 * The four existing checkouts each write one legacy subscriptions table. This
 * one writes `provider_subscriptions`, which is where a provider with no legacy
 * table keeps its customers. Payment handling is deliberately identical to
 * BeachClubCheckout — same hooks, same panels, same reserve-then-update
 * ordering — so there is one payment flow on the platform, not five.
 */
interface PlanRow {
  id: string;
  provider_id: string;
  name: string;
  description: string | null;
  price_cents: number | null;
  period: string | null;
  pricing_mode: string | null;
  periods_default: number | null;
  periods_min: number | null;
  periods_max: number | null;
  included_quantity: number | null;
  included_unit: string | null;
  provider_name: string | null;
}

/** The quote answers with a reason, not a sentence. */
const PROMO_REFUSALS: Record<string, string> = {
  unknown: tr("No such code."),
  inactive: tr("That code is not running."),
  "not-yet": tr("That code has not started yet."),
  expired: tr("That code has expired."),
  "wrong-business": tr("That code is for a different business."),
  "too-small": tr("Your order is below this code's minimum."),
  "used-up": tr("That code has been fully used."),
  "already-used": tr("You have already used that code."),
};

const UniversalPlanCheckout = () => {
  useSeo({ title: tr("Checkout") });
  const { archetypeKey: serviceSegment, planId } = useParams<{ archetypeKey: string; planId: string }>();
  const [searchParams] = useSearchParams();
  /**
   * `?renew=<subId>` turns this screen from a purchase into an extension. Every
   * question is the same and every payment method is the same — what changes is
   * that nothing is inserted: the server extends the row that exists, once,
   * against a payment it verified itself.
   */
  const renewSubId = searchParams.get("renew");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { userData } = useAuth();
  const userUuid = useUserUuid();

  const [showPayment, setShowPayment] = useState(false);
  const [isPaid, setIsPaid] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  /** A bank / Tigo Money order: placed, but waiting for an admin to see the money. */
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [startDate, setStartDate] = useState(format(nowHN(), "yyyy-MM-dd"));
  // The universal checkout collected nothing but a start date. Every other
  // purchase on the platform asks how to reach the buyer and lets them say
  // something; a massage booked here had neither.
  const [phone, setPhone] = useState("");
  const [phoneErr, setPhoneErr] = useState("");
  const [notes, setNotes] = useState("");
  usePhonePrefill(phone, setPhone);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("lightning");
  const mutationCalledRef = useRef(false);
  const pendingSubIdRef = useRef<string | null>(null);
  /** The other portions' rows, when a food order has more than one. */
  const pendingExtraIdsRef = useRef<string[]>([]);
  /** Minted once per screen, so a retried call extends the period once. */
  const renewKeyRef = useRef<string | null>(null);

  const { btcPrice, isLoading: isPriceLoading, convertToSats, refreshPrice } = useBtcPrice();
  // Renewals are verified server-side per rail; the renewal endpoint checks a
  // crypto-gateway payment with NOWPayments too, so renewals offer it as well.
  // A bank transfer is confirmed by hand, and the renewal endpoint only
  // extends a period against a payment it can verify itself, so renewals
  // never offer it.
  const { enabled: enabledMethods, addSurchargeCents, surchargePercent } = usePaymentMethods({
    supported: renewSubId
      ? ["lightning", "onchain", "crypto_gateway", "paypal"]
      : ["lightning", "onchain", "crypto_gateway", "paypal", "bank_transfer"],
  });

  useEffect(() => {
    if (enabledMethods.length > 0 && !enabledMethods.includes(paymentMethod)) {
      setPaymentMethod(enabledMethods[0]);
    }
  }, [enabledMethods, paymentMethod]);

  const listingHref = serviceListingHref(serviceSegment ?? "");

  const { data: plan, isLoading: planLoading, isError: planError } = useQuery({
    queryKey: ["checkout-plan", planId],
    enabled: !!planId,
    queryFn: () => resolveCheckoutPlan(planId!),
  });

  // The business's sales funnel (lib/funnel): reached the till.
  useTrackFunnel("checkout_start", plan?.providerUniversalId, planId);
  // …and pressed Pay with a method chosen (every rail, PayPal included).
  useTrackFunnel("payment_chosen", plan?.providerUniversalId, planId, showPayment);

  /**
   * Whether the business takes bookings — same query (and cache) as the
   * provider page's "Book a time" door. A purchase that opens calendars has an
   * obvious next step, and the success screen should hand it over rather than
   * leave the customer to find their way back to the provider.
   */
  const bookableQ = useQuery({
    queryKey: ["provider-has-calendars", plan?.providerUniversalId],
    enabled: !!plan?.providerUniversalId,
    staleTime: 60_000,
    queryFn: async () => {
      const { count, error } = await supabaseDb
        .from("bookable_resources")
        .select("id", { count: "exact", head: true })
        .eq("provider_id", plan!.providerUniversalId)
        .eq("status", "active");
      if (error) throw error;
      return count ?? 0;
    },
  });
  const canBook = (bookableQ.data ?? 0) > 0;

  /**
   * How much of it, and for how long — read off the plan rather than assumed.
   *
   * Until now this checkout sold exactly one period at one price, because that
   * was the only shape it knew. The plan now says how many periods it offers
   * and whether the price is per person, so the arithmetic follows the plan
   * instead of the plan following the arithmetic.
   */
  const periodsMin = plan?.periodsMin ?? 1;
  const periodsCeiling = plan?.periodsMax ?? periodsMin;
  const [periods, setPeriods] = useState(1);
  const [people, setPeople] = useState(1);
  /**
   * Portions — food only. N portions are N subscriptions (each one is a person
   * eating, cooked and delivered on its own), written together and paid once,
   * exactly as the cart has always done it.
   */
  const [portions, setPortions] = useState(1);
  const [selections, setSelections] = useState<string[]>([]);
  const [address, setAddress] = useState("");
  const [area, setArea] = useState("");
  /** The contact card starts closed and opens itself when something is missing. */
  const [detailsOpen, setDetailsOpen] = useState(false);
  /**
   * What is being renewed. Loaded from the plan's own service, because that is
   * what says which table the subscription lives in — the same seam the writer
   * uses, read from instead of written to.
   */
  const { data: renewSubject, isLoading: renewLoading } = useQuery({
    queryKey: ["checkout-renewal", plan?.service, renewSubId],
    enabled: !!renewSubId && !!plan,
    queryFn: () => fetchRenewalSubject(plan!.service, renewSubId!),
  });
  const renewing = !!renewSubId && !!renewSubject;
  const renewWindow = plan && renewSubject ? renewalWindow(plan, renewSubject) : null;

  useEffect(() => {
    if (!renewSubject) return;
    // A renewal is the same subscription again: same term, same people, same
    // answers. Asking for them a second time invites a different answer, and
    // the server would extend by the original term regardless.
    setPeriods(renewSubject.periods);
    setPeople(renewSubject.people);
    if (renewSubject.phone) setPhone(renewSubject.phone);
    if (renewSubject.notes) setNotes(renewSubject.notes);
    if (renewSubject.address) setAddress(renewSubject.address);
    if (renewSubject.area) setArea(renewSubject.area);
    if (renewSubject.selections.length) setSelections(renewSubject.selections);
  }, [renewSubject]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!plan || renewSubId) return;
    setPeriods(plan.periodsDefault);
    // Pre-pick as many options as the plan allows, in its own order: a
    // customer who wants exactly what the plan implies should not have to
    // assemble it themselves.
    if (plan.selection) {
      // What the plan page already asked ("?meals=lunch,dinner") arrives
      // picked — the customer is not asked the same question twice.
      const valid = new Set(plan.selection.options.map((o) => o.key));
      const fromPage = (searchParams.get("meals") ?? "").split(",").map((k) => k.trim()).filter((k) => valid.has(k));
      setSelections(fromPage.length
        ? fromPage.slice(0, plan.selection.max)
        : plan.selection.options.slice(0, plan.selection.max).map((o) => o.key));
    }
  }, [plan?.universalId]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Collapsed is the resting state, but a card that says "needed before you can
   * pay" and hides the field behind a chevron is a dead end. So it opens itself
   * the moment we know something required is missing, and stays under the
   * customer's control after that.
   */

  const perPerson = plan?.pricingMode === "per_person";
  const unitCents = plan?.unitCents ?? 0;
  const isFoodPlan = plan?.service === "food";
  const unitTotalCents = plan ? totalFor(plan, periods, people) : 0;
  const multi = portions > 1;
  const totalCents = unitTotalCents * portions;
  // How long and how many — THE rule (lib/checkout/orderShape), shared with the cart.
  const shape = plan ? orderShape(plan) : null;
  const termOptions = shape?.termOptions ?? [];

  /**
   * How it reaches them (lib/delivery/zones): self-service, a visit, or a
   * delivery — whichever the offer allows, the customer picks one. A visit or
   * a delivery needs the pin; the business's own zones (else, for a delivery,
   * the platform's) say whether that spot is served, the fee and the time.
   * The database prices it again when the row lands (stamp_order_delivery)
   * and refuses a pin outside the zone.
   */
  const offerModes: ServiceMode[] = renewSubId ? [] : orderedModes(plan?.delivery.modes ?? []);
  const [modeChoice, setModeChoice] = useState<ServiceMode | null>(null);
  const serviceMode: ServiceMode | null = offerModes.length
    ? (modeChoice && offerModes.includes(modeChoice) ? modeChoice : offerModes[0])
    : null;
  const visit = serviceMode === "on_site";
  // "wantsDelivery" = the order needs the customer's pin (a delivery or a visit).
  const wantsDelivery = needsPin(serviceMode);
  const zonesQ = useDeliveryZones(offerModes.includes("delivery"));
  const ownZonesQ = useProviderZones(plan?.providerUniversalId, offerModes.some(needsPin));
  const { address: savedAddress, setAddress: saveAddress } = useLocationControl();
  const [dropOff, setDropOff] = useState<DeliveryAddress | null>(null);
  const point = dropOff ?? savedAddress;
  const [doorDetails, setDoorDetails] = useState("");
  useEffect(() => {
    if (savedAddress?.details && !doorDetails) setDoorDetails(savedAddress.details);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedAddress?.details]);
  const [mapOpen, setMapOpen] = useState(false);
  const quoteAt = (pt: { lat: number; lng: number }): DeliveryQuote | null =>
    plan && serviceMode && wantsDelivery
      ? quoteFor(serviceMode, plan.delivery, zonesQ.data ?? [], ownZonesQ.data ?? [], pt, totalCents)
      : null;
  const quote: DeliveryQuote | null = point ? quoteAt(point) : null;
  const quoteOk = quote?.ok ? (quote as Extract<DeliveryQuote, { ok: true }>) : null;
  const deliveryFeeCents = quoteOk?.feeCents ?? 0;

  // A delivered order's address is the pin, asked for in its own card.
  // An offer that names its ways asks for the pin (or nothing), not the text address.
  const needsTextAddress = !!plan?.needsAddress && !serviceMode;
  const missingDetails = !phone.trim() || (needsTextAddress && !address.trim());
  useEffect(() => { if (missingDetails) setDetailsOpen(true); }, [missingDetails]);

  /**
   * A promo code, and what the DATABASE says it is worth.
   *
   * The figure is never computed here. `promo_quote` is the only thing that
   * decides it, and a trigger recomputes the same answer when the row is
   * written — so a page that claimed more would simply be refused by Postgres.
   * This asks, shows the answer, and passes it along.
   */
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<{ code: string; discountCents: number } | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoChecking, setPromoChecking] = useState(false);

  const applyPromo = async (given?: string) => {
    const code = (given ?? promoInput).trim().toUpperCase();
    if (!code || !plan) return;
    setPromoChecking(true);
    setPromoError(null);
    try {
      const { data, error } = await supabaseDb.rpc("promo_quote", {
        p_code: code,
        p_user_id: userUuid ?? null,
        p_provider_id: plan.providerUniversalId ?? null,
        p_amount_cents: totalCents,
      });
      if (error) throw error;
      const q = data as { ok: boolean; reason?: string; discount_cents?: number; code?: string };
      if (!q?.ok) {
        setPromo(null);
        setPromoError(PROMO_REFUSALS[q?.reason ?? ""] ?? tr("That code will not work here."));
        return;
      }
      setPromo({ code: q.code ?? code, discountCents: q.discount_cents ?? 0 });
    } catch {
      setPromo(null);
      setPromoError(tr("Could not check that code just now."));
    } finally {
      setPromoChecking(false);
    }
  };

  /**
   * `?promo=CODE` — a link that carries a code (the win-back email's personal
   * one) fills the field and checks it once the plan is known, so the customer
   * sees the reduced total without typing anything. A renewal takes no code.
   */
  const linkPromo = searchParams.get("promo");
  const linkPromoTriedRef = useRef(false);
  useEffect(() => {
    if (!linkPromo || renewSubId || linkPromoTriedRef.current || !plan || totalCents <= 0) return;
    linkPromoTriedRef.current = true;
    setPromoInput(linkPromo.toUpperCase());
    void applyPromo(linkPromo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkPromo, renewSubId, plan, totalCents]);

  /**
   * The business's own discount (a sale, a new-customer price, a pay-ahead
   * step) — asked of the database for THIS order: this plan, this many
   * periods, this person. The figure is a claim the order trigger re-prices.
   * Not on a renewal (it extends the row at list price) or a multi-portion
   * order (one row, one reduction).
   */
  const offerQ = useQuery({
    queryKey: ["checkout-offer", plan?.universalId, userUuid, periods, totalCents],
    enabled: !!plan && !renewSubId && !multi && totalCents > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabaseDb.rpc("discount_quote_for_plan", {
        p_plan_id: String(plan!.universalId ?? plan!.subjectPlanId),
        p_user_id: userUuid ?? null,
        p_periods: periods,
        p_amount_cents: totalCents,
      });
      if (error) return null;
      return data as DiscountQuote | null;
    },
  });
  const offer = offerQ.data?.ok && offerQ.data.discount_id ? offerQ.data : null;
  // Pay-ahead steps, written on the term chips so a longer term shows what it saves.
  const { data: liveDiscounts } = useActiveDiscounts();
  const prepayBadge = (n: number) => {
    if (!plan) return null;
    const pct = prepayPctFor(liveDiscounts, {
      providerId: plan.providerUniversalId, id: plan.universalId, parentId: plan.parentPlanId, priceCents: plan.unitCents,
    }, n);
    return pct > 0 ? `−${pct}%` : null;
  };

  // A code and a bonus are written onto ONE row, and the database recomputes
  // each on the row it sits on — so they apply to single orders only.
  // Discounts never stack: the customer gets the larger of the code and the
  // business's own discount, and the row carries only that one.
  // A renewal is charged the plan's price: the server checks the payment
  // against it (a renewal writes no row, so a code or bonus would neither be
  // recorded nor accepted).
  const promoCents = multi || renewSubId ? 0 : Math.min(promo?.discountCents ?? 0, totalCents);
  const offerCents = multi || renewSubId ? 0 : Math.min(Number(offer?.discount_cents) || 0, totalCents);
  const useOffer = offerCents > 0 && offerCents >= promoCents;
  const discountCents = useOffer ? offerCents : promoCents;

  /**
   * Bonus balance, spent on this order.
   *
   * Applied AFTER the promo, on what is left — two reductions that each took
   * the full price could between them exceed it. The figure written to the row
   * is a claim: the database re-reads the balance when the order is written
   * and refuses anything larger, so nothing here is load-bearing.
   */
  const { balanceCents } = useBonusBalance();
  const [useBonus, setUseBonus] = useState(false);
  const afterPromoCents = Math.max(0, totalCents - discountCents);
  const bonusRules = useBonusRules();
  // Capped as the database caps it — asking for more refuses the whole order.
  const bonusUsableCents = multi || renewSubId ? 0 : bonusSpendCents(balanceCents, totalCents, afterPromoCents, bonusRules.maxSharePct);
  const bonusCents = useBonus ? bonusUsableCents : 0;
  // What this order gives back once paid: on the goods actually paid for.
  const bonusEarnedCents = multi ? 0 : bonusEarnCents(afterPromoCents - bonusCents, bonusRules.cashbackPct);

  // VAT, the business's own rate, on the goods after the promo (lib/checkout/vat).
  const vatPct = plan?.vatPct ?? 0;
  const vatCents = vatCentsFor(afterPromoCents, vatPct);

  // The delivery fee and VAT ride on top: a promo or a bonus takes off the goods, not the courier or the tax.
  const payableCents = Math.max(0, afterPromoCents - bonusCents) + vatCents + deliveryFeeCents;
  const effectiveTotalCents = addSurchargeCents(payableCents, paymentMethod);

  /**
   * PayPal can renew any subscription by itself (PayPal Subscriptions) — food,
   * cleaning, memberships and universal plans alike. The repeating charge is
   * the term bought here (N weeks, N months…) at list price, so a promo or a
   * bonus credit, which only make the FIRST term cheaper, rules it out, as
   * does a one-off. On by default and said plainly next to the button.
   */
  const [autoRenew, setAutoRenew] = useState(true);
  // Everything that allows auto-renew except the term's length…
  const autoRenewPossible =
    // The business's own discount is fine: PayPal bills the first term at the
    // discounted price (a one-cycle trial) and then the list price.
    !!plan && !plan.oneTime && !renewSubId && (discountCents === 0 || useOffer) && bonusCents === 0 && !multi
    // PayPal would repeat the price without the delivery — not until renewals deliver too.
    && deliveryFeeCents === 0;
  // …and the term too: PayPal repeats at most 52 weeks / 12 months / 1 year.
  const termTooLongToRenew = autoRenewPossible && !paypalCanRenew(plan!.period, periods);
  const autoRenewEligible = autoRenewPossible && !termTooLongToRenew;
  /** "month", "4 weeks", "3 months" — the term PayPal will repeat. */
  const renewTerm = plan ? (periods > 1 ? termLabelFor(plan.period, periods) : periodNoun(plan.period) || tr("period")) : tr("period");
  const feePct = surchargePercent(paymentMethod);
  /** What each LATER term costs — the list price — when the first one is discounted. */
  const renewEffectiveCents = useOffer
    ? addSurchargeCents(totalCents + vatCentsFor(totalCents, vatPct) + deliveryFeeCents, paymentMethod)
    : effectiveTotalCents;
  const renewSentence = useOffer && renewEffectiveCents !== effectiveTotalCents
    ? tr("{now} now, then {next} every {term}", { now: formatUSD(effectiveTotalCents), next: formatUSD(renewEffectiveCents), term: renewTerm })
    : tr("{amount} every {term}", { amount: formatUSD(effectiveTotalCents), term: renewTerm });
  const estimatedSats = convertToSats(centsToDollars(effectiveTotalCents));
  // A renewal does not get to choose when it starts: it starts the day the
  // current period ends, or today if that has already passed.
  const effectiveStart = renewWindow?.start ?? startDate;
  const endDate = renewWindow?.end
    ?? (plan ? endDateOf(plan, startDate, periods) : new Date(`${startDate}T00:00:00`));

  // GA4: what was about to be bought, and that it was.
  const gaItems = plan ? [gaItem({ id: String(plan.universalId), name: plan.name, priceCents: totalCents, brand: plan.providerName ?? null })] : [];
  const checkoutTracked = useRef(false);
  useEffect(() => {
    if (!plan || totalCents <= 0 || checkoutTracked.current) return;
    checkoutTracked.current = true;
    trackEvent("begin_checkout", { currency: "USD", value: totalCents / 100, items: gaItems });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.universalId, totalCents]);
  const trackPurchase = (ref: string, method: string) =>
    trackEvent("purchase", { transaction_id: ref, currency: "USD", value: afterPromoCents / 100, payment_type: method, items: gaItems });

  const inv = useInvoicePayment({
    onPaid: (paymentRef, method) => {
      setIsPaid(true);
      trackPurchase(paymentRef, method);
      if (!mutationCalledRef.current) {
        mutationCalledRef.current = true;
        createSubscription.mutate({ paymentRef, status: "paid", method });
      }
    },
    // The reference goes on the reserved row as soon as it exists, so a
    // tab that dies before the payment confirms still leaves something the
    // reconcile cron can verify. See lib/payments/pendingReference.
    onInvoiceReady: (paymentRef, method) => {
      // A renewal reserved nothing, so there is nothing to attach it to. The
      // audit row carries the reference instead, written by the server.
      if (renewSubId) return;
      attachAll(paymentRef, method);
    },
  });

  /**
   * The one seam that is still per service: which table a purchase lands in.
   * The answers are identical; only the row shape differs, and that lives in
   * `buildSubscriptionWrite` rather than in four screens.
   */
  /** One row's share of the charge: the whole of it, or split across portions. */
  const rowCharge = (i: number) => {
    if (!multi) return effectiveTotalCents;
    const per = Math.round(effectiveTotalCents / portions);
    return i === 0 ? effectiveTotalCents - per * (portions - 1) : per;
  };
  const write = (method: string, i = 0) => buildSubscriptionWrite(plan!, {
    // The account's real id first. A Google sign-in's token id is
    // "google-…", which no table can join back to the person — their name,
    // their email and every reminder were lost on two orders that way.
    userId: userUuid ?? userData?.id ?? "",
    userUuid: userUuid ?? null,
    startDate,
    periods,
    people,
    totalCents: multi ? unitTotalCents : totalCents,
    chargedCents: rowCharge(i),
    paymentMethod: method,
    phone: phone.trim(),
    notes: notes.trim(),
    customerName: userData?.name || userData?.display_name || null,
    customerEmail: userData?.email || null,
    address: address.trim(),
    area: area.trim(),
    selections,
    promoCode: useOffer ? null : promo?.code ?? null,
    promoDiscountCents: useOffer ? 0 : discountCents,
    offerDiscountId: useOffer ? offer?.discount_id ?? null : null,
    offerDiscountCents: useOffer ? discountCents : 0,
    creditAppliedCents: bonusCents,
    vatCents: multi ? (i === 0 ? vatCents - Math.round(vatCents / portions) * (portions - 1) : Math.round(vatCents / portions)) : vatCents,
  });
  /**
   * How it reaches them. service_mode only once the offer carries the column
   * (the service_modes migration); the pin and zone only for a visit or a
   * delivery (the columns arrive with the delivery migration).
   */
  const deliveryColumns = (): Record<string, unknown> => {
    const modeCols = plan?.delivery.modesColumn && serviceMode ? { service_mode: serviceMode } : {};
    if (!wantsDelivery || !point || !quoteOk) return modeCols;
    const details = doorDetails.trim();
    return {
      ...modeCols,
      delivery_point: { lat: point.lat, lng: point.lng, line: point.line, details: details || null },
      // No zone = a visit by a business that goes anywhere.
      delivery_zone_id: quoteOk.zone?.id ?? null,
      // A claim — stamp_order_delivery recomputes it from the zone.
      delivery_fee_cents: quoteOk.feeCents,
      // A meal plan keeps its address where the kitchen has always read it.
      [isFoodPlan ? "delivery_address" : "service_address"]: [point.line, details].filter(Boolean).join(" — "),
    };
  };
  const buildRow = (method: string, i = 0) => ({ ...write(method, i).row, ...deliveryColumns() });
  const buildRows = (method: string) => Array.from({ length: portions }, (_, i) => buildRow(method, i));
  /** Every row this order wrote — one, or one per portion. */
  const allRowIds = () => [pendingSubIdRef.current, ...pendingExtraIdsRef.current].filter((x): x is string => !!x);
  const attachAll = (ref: string, method: string) => {
    for (const id of allRowIds()) void attachPaymentReference(supabaseDb, subTable(), id, ref, method);
  };
  const subTable = () => write("lightning").table;

  /**
   * Reserve the row BEFORE payment starts, and update it afterwards. If the
   * customer closes the tab mid-payment the row survives as `pending`, so an
   * admin sees an attempted purchase instead of nothing at all.
   */
  const reservePending = async (method: string): Promise<string | null> => {
    if (!plan) return null;
    // Nothing is reserved for a renewal — the row already exists, and inserting
    // a second one is exactly the bug this replaces.
    if (renewSubId) return renewSubId;
    try {
      if (pendingSubIdRef.current) {
        const ids = allRowIds();
        await Promise.all(ids.map((id, i) => supabaseDb
          .from(subTable())
          .update({ ...buildRow(method, i), updated_at: new Date().toISOString() })
          .eq("id", id)));
        return pendingSubIdRef.current;
      }
      const { data, error } = await supabaseDb
        .from(subTable())
        .insert(buildRows(method))
        .select("id");
      if (error) throw error;
      const ids = (data ?? []).map((r: { id: string }) => r.id);
      pendingSubIdRef.current = ids[0] ?? null;
      pendingExtraIdsRef.current = ids.slice(1);
      return pendingSubIdRef.current;
    } catch (err: any) {
      const refusal = Object.keys(DELIVERY_REFUSALS).find((k) => String(err?.message ?? "").includes(k));
      toast.error(refusal ? DELIVERY_REFUSALS[refusal] : err?.message || tr("Could not reserve subscription"));
      return null;
    }
  };

  const createSubscription = useMutation({
    mutationFn: async (o: { paymentRef: string; status: "paid" | "pending"; method: string }) => {
      if (!plan) throw new Error(tr("Missing plan data"));

      if (renewSubId) {
        // The server verifies the reference with the payment provider before it
        // moves the dates — a token alone cannot extend a period for free — and
        // the idempotency key makes a retried call return the same outcome
        // instead of buying a second term.
        const idempotencyKey = renewKeyRef.current ?? crypto.randomUUID();
        renewKeyRef.current = idempotencyKey;
        const { error } = await accountApi(renewalEndpoint(plan.service, renewSubId), {
          method: "POST",
          body: JSON.stringify({
            payment_method: o.method,
            payment_reference: o.paymentRef,
            amount_cents: totalCents,
            // VAT is not a fee: it is the business's, recomputed from the order's own rate.
            surcharge_cents: Math.max(0, effectiveTotalCents - totalCents - vatCents),
            idempotency_key: idempotencyKey,
          }),
        });
        if (error) throw new Error(error.message || tr("Renewal failed"));
        return { id: renewSubId };
      }

      const patch = {
        payment_status: o.status,
        payment_method: o.method,
        payment_reference: o.paymentRef,
        status: o.status === "paid" ? "active" : "pending",
        updated_at: new Date().toISOString(),
      };
      if (pendingSubIdRef.current) {
        const { data, error } = await supabaseDb
          .from(subTable())
          .update(patch).in("id", allRowIds()).select();
        if (error) throw error;
        return (data ?? []).find((r: { id: string }) => r.id === pendingSubIdRef.current) ?? (data ?? [])[0];
      }
      const { data, error } = await supabaseDb
        .from(subTable())
        .insert(buildRows(o.method).map((r) => ({ ...r, ...patch })))
        .select();
      if (error) throw error;
      const rows = data ?? [];
      pendingSubIdRef.current = rows[0]?.id ?? null;
      pendingExtraIdsRef.current = rows.slice(1).map((r: { id: string }) => r.id);
      return rows[0];
    },
    onSuccess: (row: any, o) => {
      if (o.status === "pending") {
        // Not paid yet: the admin checks the account first, and the business
        // hears about the order when the admin confirms it.
        void notifyManualPayment(subTable() as any, row?.id, o.paymentRef);
        setAwaitingConfirmation(true);
      } else {
        // The business that has to fulfil this hears about it now — owner and
        // team both. Fire-and-forget; the reconcile cron covers a tab that dies
        // first, and the server's ledger stops the two colliding.
        void notifyProviderOfOrder(subTable() as any, row?.id);
      }
      queryClient.invalidateQueries({ queryKey: ["my-universal-subscriptions"] });
      queryClient.invalidateQueries({ queryKey: ["admin-marketplace-subscriptions"] });
      // A renewal changes a row the subscriptions page is already showing, and
      // the whole point is that the new end date appears when they land there.
      if (renewSubId) {
        queryClient.invalidateQueries({ queryKey: ["checkout-renewal"] });
        ["my-food-subscriptions", "my-cleaning-subscriptions-all", "my-beach-subs", "my-linked-client-subscriptions"]
          .forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
      }
      setShowSuccess(true);
    },
    onError: (e: Error) => {
      toast.error(e.message);
      mutationCalledRef.current = false;
    },
  });

  const paymentMeta = () => ({
    service_name: plan?.providerName ?? "Subscription",
    client_name: userData?.name || userData?.display_name || userData?.email || undefined,
    client_email: userData?.email,
    plan_name: plan?.name,
    duration: termLabelFor(plan?.period ?? null, periods),
    booking_id: planId,
    admin_url: `${publicSiteUrl()}/admin/marketplace/plans`,
    selected_date_time: startDate,
  });

  const startPayment = async () => {
    if (!plan) return;
    if (totalCents <= 0) { toast.error(tr("This plan has no price yet.")); return; }
    if (!startDate) { toast.error(tr("Choose a start date.")); return; }
    // The card says WhatsApp is required; this is where that becomes true.
    // A business with no way to reach the customer cannot confirm, reschedule
    // or find the door.
    if (!phone.trim()) {
      setPhoneErr(tr("We need a WhatsApp number to reach you about this order."));
      setDetailsOpen(true);
      toast.error(tr("Add your WhatsApp number."));
      return;
    }
    if (wantsDelivery) {
      const where = visit ? tr("Where should they come?") : tr("Where should we deliver it?");
      if (!point) { toast.error(where); setMapOpen(true); return; }
      if (!quoteOk) { toast.error(quote ? quoteLine(quote) : where); setMapOpen(true); return; }
    }
    if (needsTextAddress && !address.trim()) {
      toast.error(plan.fulfilment === "deliveries" ? tr("Where should it be delivered?") : tr("Where should we come?"));
      return;
    }
    if (plan.selection && selections.length < plan.selection.min) {
      toast.error(tr("Pick at least {min} — {toLowerCase}.", { min: plan.selection.min, toLowerCase: plan.selection.label.toLowerCase() }));
      return;
    }
    // provider_subscriptions.user_id is a uuid column and the JWT id may be a
    // Google-format string; inserting that raises 22P02 and fails the whole
    // statement. Better to say so than to lose the sale to a Postgres error.
    // A renewal inserts nothing, so it has no such constraint to satisfy.
    if (!renewSubId && !userUuid) { toast.error(tr("We couldn't verify your account. Please sign in again.")); return; }
    if (renewSubId && !renewSubject) { toast.error(tr("We couldn't load the subscription you're renewing.")); return; }

    setIsGenerating(true);
    try {
      const methodKey = paymentMethod;
      const reserved = await reservePending(methodKey);
      if (!reserved) return;

      // Both take the money in their own panel (PayPal's buttons, the coin
      // picker), so there is nothing to generate here.
      if (paymentMethod === "paypal" || paymentMethod === "crypto_gateway" || paymentMethod === "bank_transfer") {
        setShowPayment(true);
        return;
      }

      if (!btcPrice) { toast.error(tr("BTC price not loaded yet.")); return; }
      const sats = convertToSats(centsToDollars(effectiveTotalCents));
      if (sats <= 0) { toast.error(tr("Unable to calculate payment amount.")); return; }

      mutationCalledRef.current = false;
      setShowPayment(true);
      const ok = await inv.start({
        method: paymentMethod === "onchain" ? "onchain" : "lightning",
        amountCents: effectiveTotalCents,
        amountSats: sats,
        description: `${plan.providerName ?? "Plan"} - ${plan.name} - ${formatUSD(totalCents)}`,
        context: "provider_subscription",
        externalId: `sub-${plan.universalId}-${Date.now()}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 100),
        meta: paymentMeta(),
      });
      // No invoice — put the method picker back rather than an empty step.
      if (!ok) setShowPayment(false);
    } finally {
      setIsGenerating(false);
    }
  };

  /**
   * Out of the payment step, back to the choice of method. The reserved row
   * stays and is reused by the next Pay (reservePending updates it), so this
   * never leaves a second pending order behind.
   */
  const backToMethods = () => {
    inv.reset();
    setShowPayment(false);
  };

  const onExternalPaid = (ref: string, method: "crypto_gateway" | "paypal") => {
    setIsPaid(true);
    trackPurchase(ref, method);
    if (!mutationCalledRef.current) {
      mutationCalledRef.current = true;
      createSubscription.mutate({ paymentRef: ref, status: "paid", method });
    }
  };

  if (planLoading || (!!renewSubId && renewLoading)) {
    return (
      <UserLayout title={tr("Checkout")} showBackButton backTo={listingHref} showBottomNav={false}>
        <div className="mx-auto max-w-xl space-y-4 px-4 py-6">
          <Skeleton className="h-24" />
          <Skeleton className="h-56" />
        </div>
      </UserLayout>
    );
  }

  // A switched-off plan (a draft, or one withdrawn) cannot be bought by a
  // direct link — only renewed by someone who already holds it.
  if (planError || !plan || ((plan.status !== "active" || !plan.providerActive) && !renewSubId)) {
    return (
      <UserLayout title={tr("Checkout")} showBackButton backTo={listingHref} showBottomNav={false}>
        <div className="mx-auto max-w-xl px-4 py-16 text-center">
          <Sparkles className="mx-auto mb-4 h-12 w-12 text-muted-foreground/40" />
          <p className="font-semibold text-foreground">{tr("Plan not available")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("It may have been withdrawn. Browse what's on offer instead.")}</p>
          <Button asChild variant="outline" className="mt-4">
            <a href={listingHref}>{tr("Back")}</a>
          </Button>
        </div>
      </UserLayout>
    );
  }

  if (renewSubId && !renewSubject) {
    return (
      <UserLayout title={tr("Renew")} showBackButton backTo="/my-subscriptions" showBottomNav={false}>
        <div className="mx-auto max-w-xl px-4 py-16 text-center">
          <RefreshCw className="mx-auto mb-4 h-12 w-12 text-muted-foreground/40" />
          <p className="font-semibold text-foreground">{tr("Subscription not found")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr("We couldn't find the subscription you're renewing. Open it from your subscriptions and try again.")}</p>
          <Button variant="outline" className="mt-4" onClick={() => navigate("/my-subscriptions")}>{tr("My subscriptions")}</Button>
        </div>
      </UserLayout>
    );
  }

  if (showSuccess) {
    return (
      <UserLayout title={tr("Checkout")} showBackButton={false} showBottomNav={false}>
        <div className="mx-auto max-w-xl px-4 py-6">
          <CheckoutSuccessPanel
            icon={Sparkles}
            amount={formatUSD(effectiveTotalCents)}
            eyebrow={awaitingConfirmation ? tr("Order placed — confirming your payment") : renewing ? tr("Subscription extended") : plan.oneTime ? tr("Purchase confirmed") : tr("Subscription confirmed")}
            subtitle={
              awaitingConfirmation
                ? tr("We'll check the transfer and confirm your {name} within a few hours. You'll get an email and the business will contact you on WhatsApp.", { name: plan.name })
                : renewing
                ? tr("Your {name} now runs through {endDate}.", { name: plan.name, endDate: format(endDate, "d MMM yyyy", { locale: dfLocale }) })
                : plan.oneTime
                ? tr("{name} is yours. We'll be in touch with the details.", { name: plan.name })
                : tr("Your {name} subscription is active. We'll be in touch with the details.", { name: plan.name })
            }
            ctaLabel={canBook ? tr("Book a time") : tr("View my subscriptions")}
            onCta={() => navigate(canBook ? `/providers/${plan.providerUniversalId}/book` : "/my-subscriptions")}
            secondary={canBook
              ? { label: tr("My subscriptions"), onClick: () => navigate("/my-subscriptions") }
              : { label: tr("Back"), onClick: () => navigate(listingHref) }}
          />
          {/* What happens now — in the business's own words (this plan's,
              else the business's), or EverySub's until it writes some. */}
          <PushOptIn className="mt-4" />
          <HowItWorksSection providerId={plan.providerUniversalId} planId={plan.universalId} className="mt-4" />
        </div>
      </UserLayout>
    );
  }

  const orderDescription = `${plan.providerName ?? "Plan"} - ${plan.name} - ${formatUSD(effectiveTotalCents)}`;

  // Built once, placed twice: in the flow on a phone, in the sticky right
  // column on a laptop — the same total and the same button either way.
  const resume = (
  <ResumeCard
            goodsCents={totalCents}
            feeCents={Math.max(0, effectiveTotalCents - payableCents)}
            feeLabel={feePct > 0 ? tr("Fee · {feePct}%", { feePct }) : tr("Fee")}
            totalCents={effectiveTotalCents}
            extra={[
              ...(discountCents > 0
                ? [{ label: useOffer && offer ? quoteLabel(offer) : tr("Promo · {code}", { code: promo?.code }), value: `−${formatUSD(discountCents)}` }]
                : []),
              ...(bonusCents > 0
                ? [{ label: tr("Bonus"), value: `−${formatUSD(bonusCents)}` }]
                : []),
              ...(vatCents > 0
                ? [{ label: vatLabel(vatPct), value: formatUSD(vatCents) }]
                : []),
              ...(wantsDelivery && quoteOk
                ? [{ label: visit ? tr("Call-out") : tr("Delivery"), value: quoteOk.feeCents === 0 ? "Free" : formatUSD(quoteOk.feeCents) }]
                : []),
              ...(includedLabel(plan.unitQuantity, plan.unitLabel, plan.period)
                ? [{ label: tr("Included"), value: includedLabel(plan.unitQuantity, plan.unitLabel, plan.period)! }]
                : []),
              { label: tr("Term"), value: termLabelFor(plan.period, periods) },
              ...(perPerson ? [{ label: tr("People"), value: String(Math.max(1, people)) }] : []),
              ...(multi ? [{ label: tr("Portions"), value: String(portions) }] : []),
              { label: renewing ? tr("Renews from") : tr("Start date"),
                value: format(new Date(`${effectiveStart}T00:00:00`), "d MMM yyyy", { locale: dfLocale }) },
              // A one-time purchase does not "end" — the date is how long what
              // was bought stays usable (a pass, a session to schedule).
              { label: plan.oneTime ? tr("Valid until") : tr("Ends"), value: format(endDate, "d MMM yyyy", { locale: dfLocale }) },
            ]}
          />
  );
  const payBlock = (
    <>
          {/* No "Add to cart" here: by now the customer has decided, and a second
              button that leaves the checkout only made them wonder which one
              pays. Putting a plan aside lives on the plan page. */}
          {enabledMethods.length === 0 && (
            <p className="mb-2 rounded-xl bg-attention/10 px-3 py-2 text-center text-xs text-attention">{tr("Payments are temporarily unavailable. Try again in a few minutes.")}</p>
          )}
          <Button
            size="lg"
            className="w-full rounded-radius-md bg-primary font-semibold tracking-[-0.02em] text-primary-foreground hover:bg-[hsl(var(--brand-accent-hover))]"
            onClick={startPayment}
            loading={isGenerating}
            disabled={
              isGenerating ||
              totalCents <= 0 ||
              enabledMethods.length === 0 ||
              !enabledMethods.includes(paymentMethod) ||
              ((paymentMethod === "lightning" || paymentMethod === "onchain") && (isPriceLoading || !btcPrice))
            }
          >
            {/* One label, whatever the rail. The method is chosen immediately
                above and the sats equivalent is in the summary, so naming
                either here only made the same button read four ways. */}
            {payLabel(effectiveTotalCents)}
          </Button>
    </>
  );

  return (
    <UserLayout
      title={renewing ? tr("Renew") : tr("Checkout")}
      showBackButton
      backTo={renewing ? "/my-subscriptions" : listingHref}
      showBottomNav={false}
    >
      <div className="mx-auto max-w-xl pt-1 pb-[calc(var(--checkout-footer-h,180px)+16px)] md:max-w-5xl md:px-4 md:py-8">
      <div className="md:grid md:grid-cols-[minmax(0,1fr)_380px] md:items-start md:gap-8">
      <div className="min-w-0 space-y-1">
        {renewing && (
          <p className="px-1 pb-1 text-sm text-muted-foreground">{tr("Extends the same subscription — nothing new is created, and the new period starts when the current one ends.")}</p>
        )}

        {/* 1 — what is being bought. */}
        <CheckoutLineItem
          title={plan.name}
          description={[
            plan.providerName,
            plan.oneTime ? null : termLabelFor(plan.period, periods),
            multi ? `${portions} portions` : null,
            perPerson && people > 1 ? `${people} people` : null,
          ].filter(Boolean).join(" · ")}
          priceCents={totalCents}
          image={plan.image}
        />

        {/* 2 — the questions this order asks. Not personal details: when it
            starts, how long for, how many, which options. */}
        {!showPayment && (
          <CheckoutCard>
            <div>
              {/* A renewal has no start date to pick and no term to change: it
                  continues the period that exists, for the term it was bought
                  for. Offering either control would let the screen promise
                  something the server will not do. */}
              {renewing ? (
                <div className="rounded-radius-md bg-inset p-3.5">
                  <p className="text-xs text-muted-foreground">{tr("Renewing")}</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {renewSubject!.currentEnd
                      ? tr("Current period ends {format}", { format: format(new Date(`${renewSubject!.currentEnd}T00:00:00`), "d MMM yyyy", { locale: dfLocale }) })
                      : tr("Current period")}
                  </p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{trx("New period {format} → {endDate}", { format: format(new Date(`${effectiveStart}T00:00:00`), "d MMM", { locale: dfLocale }), endDate: format(endDate, "d MMM yyyy", { locale: dfLocale }) })}</p>
                </div>
              ) : (
                <FieldRows>
                  <FieldRow icon={<CalendarDays className="h-4 w-4" />} label={tr("Start date")} required>
                    <input
                      id="up-start"
                      type="date"
                      className={`${fieldInputClass} [&::-webkit-date-and-time-value]:text-left`}
                      value={startDate}
                      min={format(nowHN(), "yyyy-MM-dd")}
                      onChange={(e) => setStartDate(e.target.value)}
                      onClick={(e) => (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.()}
                    />
                  </FieldRow>
                </FieldRows>
              )}

              {/* How long and how many — the same control as the cart's. */}
              {!renewing && (
                <OrderSize
                  className="mt-4"
                  termOptions={termOptions}
                  periods={periods}
                  onPeriods={setPeriods}
                  periodNoun={periodNoun(plan.period)}
                  priceForTerm={(n) => totalFor(plan, n, people) * portions}
                  badgeForTerm={multi ? undefined : prepayBadge}
                  quantity={shape?.quantity?.noun === "person"
                    ? { value: people, onChange: setPeople, noun: "person", max: shape.quantity.max }
                    : shape?.quantity?.noun === "portion"
                      ? { value: portions, onChange: setPortions, noun: "portion", max: shape.quantity.max }
                      : null}
                />
              )}

              {/* What the customer picks INSIDE the plan. It changes nothing
                  about the price — that is what makes it a selection and not
                  an axis — so it is stored on the subscription. The options and
                  how many may be picked come from the plan, which is why this
                  screen can serve meals without knowing what a meal is. */}
              {plan.selection && (
                <>
                  <Label className="mt-4 block text-xs text-muted-foreground">{trx("{label} — pick {max}", { label: plan.selection.label, max: plan.selection.max })}</Label>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {plan.selection.options.map((opt) => {
                      const on = selections.includes(opt.key);
                      const full = selections.length >= plan.selection!.max;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setSelections((cur) =>
                            cur.includes(opt.key)
                              ? cur.filter((k) => k !== opt.key)
                              : full ? cur : [...cur, opt.key])}
                          disabled={!on && full}
                          className={`rounded-radius-md px-3.5 py-2 text-[14px] font-semibold transition-colors disabled:opacity-40 ${
                            on ? "bg-foreground text-background" : "bg-inset text-muted-foreground"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

            </div>
          </CheckoutCard>
        )}

        {/* 2b — how it reaches them: which way (when there is a choice), then
            the pin on the map with its zone's price and time, or where to
            come for self-service. */}
        {!showPayment && offerModes.length > 0 && serviceMode && (
          <CheckoutCard title={offerModes.length > 1 ? tr("How you get it") : SERVICE_MODES.find((m) => m.key === serviceMode)?.label ?? tr("Delivery")}>
            <div className="space-y-3">
              {offerModes.length > 1 && (
                <div className="flex rounded-full bg-inset p-0.5">
                  {offerModes.map((m) => (
                    <button key={m} type="button" onClick={() => setModeChoice(m)} aria-pressed={serviceMode === m}
                      className={cn("h-10 flex-1 rounded-full px-2 text-[15px] font-semibold transition-colors",
                        serviceMode === m ? "bg-segment text-foreground" : "text-muted-foreground hover:text-foreground")}>
                      {SERVICE_MODES.find((x) => x.key === m)?.customer ?? m}
                    </button>
                  ))}
                </div>
              )}
              {wantsDelivery ? (
                <>
                  <button type="button" onClick={() => setMapOpen(true)}
                    className="flex w-full items-center gap-3 rounded-radius-md bg-inset p-3 text-left transition-colors hover:bg-muted">
                    <MapPin className={cn("h-5 w-5 shrink-0", point ? "text-primary" : "text-muted-foreground")} />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-body font-semibold", point ? "text-foreground" : "text-muted-foreground")}>
                        {point?.line ?? tr("Choose the address on the map")}
                      </span>
                      {quote && (
                        <span className={cn("block truncate text-meta", quoteOk ? "text-muted-foreground" : "text-negative")}>
                          {quoteLine(quote)}
                        </span>
                      )}
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                  </button>
                  {point && (
                    <input
                      value={doorDetails}
                      onChange={(e) => setDoorDetails(e.target.value.slice(0, 200))}
                      placeholder={tr("Apartment, gate code, how to find you")}
                      aria-label={visit ? tr("How to find you") : tr("Details for the courier")}
                      className="h-12 w-full rounded-radius-md bg-inset px-3 text-body text-foreground outline-none placeholder:text-muted-foreground"
                    />
                  )}
                  {quoteOk?.freeFromCents != null && quoteOk.feeCents > 0 && (
                    <p className="text-meta text-muted-foreground">{tr("Free")}{" "}{visit ? "call-out" : "delivery"}{" "}{trx("from {freeFromCents}.", { freeFromCents: formatUSD(quoteOk.freeFromCents) })}</p>
                  )}
                </>
              ) : (
                <p className="flex items-start gap-2 text-body text-muted-foreground">
                  <Footprints className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{trx("You go to {value}", { value: plan.providerName ?? tr("the business") })}{plan.providerLocation ? <> — <span className="text-foreground">{plan.providerLocation}</span></> : null}{tr(". They'll message you on WhatsApp.")}</span>
                </p>
              )}
            </div>
            <AddressMapDialog
              open={mapOpen}
              onOpenChange={setMapOpen}
              title={visit ? tr("Where should they come?") : tr("Where should we deliver it?")}
              description={tr("Move the map until the pin sits on your door.")}
              coverage={(pt) => {
                const q = quoteAt(pt);
                return q ? { ok: q.ok, text: quoteLine(q) } : { ok: false, text: "" };
              }}
              onConfirm={(a) => { setDropOff(a); saveAddress(a); }}
            />
          </CheckoutCard>
        )}

        {/* 3 — who it is for. Collapsed to a summary, opened to be corrected:
            the same details every time, so showing them back beats asking. */}
        {!showPayment && (
          <PersonalDataCard
            name={userData?.name || userData?.display_name || null}
            lines={[userData?.email, phone, area, address]}
            open={detailsOpen}
            onEdit={() => setDetailsOpen((o) => !o)}
            incomplete={missingDetails}
          >
            <FieldRows>
              {plan.needsArea && !serviceMode && (
                <FieldRow icon={<MapPin className="h-4 w-4" />} label={tr("Residence")}>
                  <input
                    id="pc-area"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder={tr("Duna Residences")}
                    className={fieldInputClass}
                  />
                </FieldRow>
              )}

              {needsTextAddress && (
                <FieldRow
                  icon={<MapPin className="h-4 w-4" />}
                  label={plan.fulfilment === "deliveries" ? tr("Delivery address") : tr("Where the visit happens")}
                  required
                >
                  <input
                    id="pc-address"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={tr("Building, unit, anything the driver needs")}
                    className={fieldInputClass}
                  />
                </FieldRow>
              )}

              <FieldRow icon={<MessageCircle className="h-4 w-4" />} label={tr("WhatsApp")} required>
                <input
                  id="up-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+504 1234 5678"
                  value={phone}
                  onChange={(e) => { setPhone(e.target.value); if (phoneErr) setPhoneErr(""); }}
                  onBlur={() => setPhoneErr(phone.trim() ? (phoneError(phone) ?? "") : "")}
                  className={fieldInputClass}
                />
                {phoneErr && <p className="pb-2 text-xs text-destructive">{phoneErr}</p>}
              </FieldRow>

            </FieldRows>
          </PersonalDataCard>
        )}

        {/* A comment for the business — gate code, a dog in the yard, "no harsh
            chemicals". Its own card rather than a row inside Personal data:
            that card is collapsed by default, so the comment was where nobody
            looked. The business sees it on the subscriber. */}
        {!showPayment && (
          <CheckoutCard title={tr("Comment for {value}", { value: plan.providerName ?? tr("the business") })}>
            <NotesField
              value={notes}
              onChange={setNotes}
              label=""
              placeholder={tr("Gate code, a dog in the yard, preferences…")}
              title={tr("Comment for {value}", { value: plan.providerName ?? tr("the business") })}
              description={tr("They'll see it with your order. Optional.")}
            />
          </CheckoutCard>
        )}

        {/* 4 — what it adds up to. The processing fee is a line of its own:
            a number that appears only in the total is a surprise. */}
        {/* A code, and what it took off. The field is the only place a
            customer can put one in, so it sits with the money rather than
            hidden behind a link. */}
        {/* Single orders only — see discountCents. */}
        <section className={cn("rounded-radius-md bg-card p-4", (multi || showPayment || !!renewSubId) && "hidden")}>
          <Label htmlFor="promo">{tr("Promo code")}</Label>
          <div className="mt-1 flex gap-2">
            <Input
              id="promo"
              value={promoInput}
              onChange={(e) => { setPromoInput(e.target.value.toUpperCase()); setPromoError(null); }}
              placeholder={tr("VILLAGE20")}
              className="font-mono tracking-[0.12em]"
              maxLength={24}
              disabled={!!promo}
            />
            {promo ? (
              <Button variant="secondary" onClick={() => { setPromo(null); setPromoInput(""); }}>{tr("Remove")}</Button>
            ) : (
              <Button
                variant="secondary"
                onClick={() => void applyPromo()}
                disabled={promoChecking || promoInput.trim().length < 3}
                loading={promoChecking}
              >{tr("Apply")}</Button>
            )}
          </div>
          {promoError && <p className="mt-1 text-[13px] text-destructive">{promoError}</p>}
          {promo && !useOffer && (
            <p className="mt-1 text-[13px] text-positive">{trx("{code} applied — {discountCents} off", { code: promo.code, discountCents: formatUSD(discountCents) })}</p>
          )}
          {/* Discounts do not stack — say which one won, so a code that "did nothing" is explained. */}
          {useOffer && offer && (
            <p className="mt-1 text-meta text-positive">{trx("{quoteLabel} — {discountCents} off", { quoteLabel: quoteLabel(offer), discountCents: formatUSD(discountCents) })}{promo ? tr(". That's more than {code} gives, so the code isn't used.", { code: promo.code }) : tr(" already applied.")}
            </p>
          )}
        </section>

        {/* Bonus. Only when there is some — an empty balance is a row that
            teaches the customer nothing and takes up the same space. */}
        {/* Hidden once the invoice exists: its amount is fixed, and a total
            that moved under it would no longer be what the QR charges. */}
        {bonusUsableCents > 0 && !showPayment && (
          <section className="flex items-center gap-3 rounded-radius-md bg-card p-4">
            <Gift className="h-5 w-5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-foreground">{tr("Use your bonus")}</p>
              <p className="text-[13px] text-muted-foreground">{trx("{balanceCents} available", { balanceCents: formatUSD(balanceCents) })}{bonusUsableCents < balanceCents
                  ? tr(" — up to {bonusUsableCents} on this order", { bonusUsableCents: formatUSD(bonusUsableCents) })
                  : ""}
              </p>
            </div>
            <Switch checked={useBonus} onCheckedChange={setUseBonus} />
          </section>
        )}

        {/* What this order gives back. Said before paying, because a reward
            you only learn about afterwards does not bring anyone back. */}
        {bonusEarnedCents > 0 && !showPayment && (
          <p className="flex items-center gap-2 px-1 text-meta text-muted-foreground">
            <Gift className="h-4 w-4 shrink-0 text-primary" />
            <span>{tr("You'll get")}{" "}<span className="font-semibold text-foreground">{formatUSD(bonusEarnedCents)}</span>{" "}{tr("back as bonus once this is paid — spend it on your next order or renewal.")}</span>
          </p>
        )}

        <div className="md:hidden">{resume}</div>

        {showPayment && paymentMethod === "bank_transfer" ? (
          <BankTransferPanel
            totalCents={effectiveTotalCents}
            orderCode={orderCodeFor(pendingSubIdRef.current)}
            submitting={createSubscription.isPending}
            onBack={backToMethods}
            onSent={(reference) => {
              if (mutationCalledRef.current) return;
              mutationCalledRef.current = true;
              createSubscription.mutate({
                paymentRef: reference || orderCodeFor(pendingSubIdRef.current),
                status: "pending",
                method: "bank_transfer",
              });
            }}
          />
        ) : showPayment && paymentMethod === "paypal" ? (
          <section className="overflow-hidden rounded-radius-md bg-card p-4">
            <h2 className="mb-4 text-xl font-semibold tracking-[-0.02em] text-foreground">{tr("Pay with PayPal")}</h2>
            {isPaid ? (
              <div className="flex items-center justify-center gap-2 rounded-radius-md bg-positive/10 p-4">
                <CheckCircle2 className="h-5 w-5 text-positive" />
                <span className="text-sm font-medium text-positive">{tr("Payment received! Activating…")}</span>
              </div>
            ) : (
              <div className="space-y-4">
                {autoRenewEligible && (
                  <label className="flex cursor-pointer items-start gap-3 rounded-radius-md bg-muted p-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-primary"
                      checked={autoRenew}
                      onChange={(e) => setAutoRenew(e.target.checked)}
                    />
                    <span>
                      <span className="font-medium text-foreground">{trx("Renew automatically every {renewTerm}", { renewTerm })}</span>
                      <span className="block text-muted-foreground">{trx("PayPal charges {renewSentence} until you cancel — any time, from My subscriptions or your PayPal account.", { renewSentence })}</span>
                    </span>
                  </label>
                )}
                {autoRenewEligible && autoRenew ? (
                  <PayPalSubscriptionPanel
                    service={plan.service}
                    key="paypal-subscription"
                    getRowId={() => pendingSubIdRef.current}
                    onPaid={(id: string) => onExternalPaid(id, "paypal")}
                  />
                ) : (
                  <PayPalPanel
                    key="paypal-once"
                    totalCents={effectiveTotalCents}
                    onPaid={(id: string) => onExternalPaid(id, "paypal")}
                    // On the reserved row before approval, so the reconcile
                    // cron can still find a capture whose tab died.
                    onOrderCreated={(id: string) => { if (!renewSubId) attachAll(id, "paypal"); }}
                    orderMeta={{ description: orderDescription, ...paymentMeta() }}
                  />
                )}
              </div>
            )}
          </section>
        ) : showPayment && paymentMethod === "crypto_gateway" ? (
          <CryptoGatewayPanel
            totalCents={effectiveTotalCents}
            meta={{
              description: orderDescription,
              ...paymentMeta(),
              // A renewal tells the server what it renews, so the server
              // extends the subscription itself once paid — even if this tab
              // is closed by then. Same split the renewal call sends.
              ...(renewSubId && plan
                ? {
                    // Same routing as renewalEndpoint(): anything else is a universal plan.
                    renew_service: (["food", "cleaning", "beach"] as string[]).includes(plan.service) ? plan.service : "plan",
                    renew_subscription_id: renewSubId,
                    renew_amount_cents: totalCents,
                    renew_surcharge_cents: Math.max(0, effectiveTotalCents - totalCents - vatCents),
                  }
                : {}),
            }}
            isPaid={isPaid}
            successLabel={tr("Activating subscription…")}
            onPaid={(id) => onExternalPaid(id, "crypto_gateway")}
            // Same reason as the Bitcoin rails: the reference must be on the
            // reserved row before the customer pays, or a closed tab strands it.
            onInvoiceReady={(id) => {
              if (renewSubId) return;
              attachAll(id, "crypto_gateway");
            }}
          />
        ) : showPayment && (inv.state.invoice || inv.state.address) ? (
          <InvoiceQrPanel
            mode={inv.state.invoice ? "lightning" : "onchain"}
            invoice={inv.state.invoice}
            address={inv.state.address}
            uri={inv.state.uri}
            sats={inv.state.sats ?? 0}
            totalCents={effectiveTotalCents}
            isPaid={isPaid}
            isExpired={inv.state.isExpired}
            onRetry={() => { inv.reset(); void startPayment(); }}
            successLabel={tr("Activating subscription…")}
          />
        ) : !showPayment ? (
          <CheckoutCard title={tr("Payment method")}>
            <PaymentMethodTiles value={paymentMethod} onChange={setPaymentMethod} available={enabledMethods} />

            {/* Said before the PayPal step, not only on it: choosing PayPal here
                means the plan renews by itself, and that should never be news
                on the button that charges. */}
            {paymentMethod === "paypal" && termTooLongToRenew && (
              <div className="mt-3 flex items-start gap-2 rounded-radius-sm bg-inset px-3 py-2.5 text-sm text-muted-foreground">
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span>{trx("{termLabelFor} is paid once — PayPal can renew a term of up to a year. We'll remind you before it ends.", { termLabelFor: termLabelFor(plan.period, periods) })}</span>
              </div>
            )}
            {paymentMethod === "paypal" && autoRenewEligible && (
              <div className="mt-3 flex items-start gap-2 rounded-radius-sm bg-inset px-3 py-2.5 text-sm text-muted-foreground">
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span>{trx("With PayPal this renews automatically: {renewSentence} until you cancel. You can switch it off on the next step, or cancel any time in My subscriptions.", { renewSentence })}</span>
              </div>
            )}

            {/* The sats figure lives here rather than in the button: it moves
                with the exchange rate, and a total that changes while you read
                it belongs next to the rate that changed it. */}
            {(paymentMethod === "lightning" || paymentMethod === "onchain") && btcPrice && (
              <div className="mt-3 flex items-center justify-between rounded-radius-sm bg-inset px-3 py-2.5 text-sm text-muted-foreground">
                <span>{trx("≈ {toLocaleString} sats", { toLocaleString: (inv.state.sats ?? estimatedSats).toLocaleString() })}<span className="mx-1.5 opacity-40">·</span>{trx("1 BTC = ${toLocaleString}", { toLocaleString: btcPrice.toLocaleString() })}</span>
                <Button variant="ghost" size="iconSm" onClick={refreshPrice} aria-label={tr("Refresh Bitcoin price")}>
                  <RefreshCw className="h-3 w-3" />
                </Button>
              </div>
            )}
            {paymentMethod === "crypto_gateway" && (
              <p className="mt-3 rounded-radius-sm bg-inset px-3 py-2.5 text-sm text-muted-foreground">{tr("USDT, USDC, ETH, SOL and more. You pick the coin on the next step.")}</p>
            )}
            {paymentMethod === "paypal" && (
              <p className="mt-3 rounded-radius-sm bg-inset px-3 py-2.5 text-sm text-muted-foreground">{tr("Card or PayPal balance, on PayPal's own checkout.")}</p>
            )}
          </CheckoutCard>
        ) : (
          // Paying, but nothing to show yet: the invoice is still being made.
          <div className="flex items-center justify-center rounded-radius-md bg-card p-8">
            <Spinner size="md" />
          </div>
        )}

        {showPayment && !isPaid && (
          <Button variant="ghost" className="w-full" onClick={backToMethods}>{tr("Change payment method")}</Button>
        )}
      </div>

      {/* The total and the button, held in view while the form scrolls. */}
      <aside className="hidden space-y-1 md:sticky md:top-24 md:block">
        {resume}
        {!showPayment && <div className="rounded-radius-lg bg-card p-4">{payBlock}</div>}
      </aside>
      </div>
      </div>

      {!showPayment && (
        <div className="md:hidden">
          <CheckoutStickyFooter>{payBlock}</CheckoutStickyFooter>
        </div>
      )}
    </UserLayout>
  );
};

/**
 * Plus and minus, because a number a customer has to type is a number they can
 * get wrong — and the bounds come from the plan, so the control cannot offer
 * a quantity the provider does not sell.
 */

export default UniversalPlanCheckout;
