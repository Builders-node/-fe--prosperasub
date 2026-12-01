import { describeEntitlement, readEntitlements } from "@/lib/plans/entitlements";
import { FoundingPartnerBadge } from "@/components/provider/FoundingPartnerBadge";
import { DealPanel } from "@/components/discounts/DealPanel";
import { useTrackFunnel } from "@/lib/funnel";
import { UpsellSection } from "@/components/patterns/UpsellSection";
import { Breadcrumbs } from "@/components/patterns/Breadcrumbs";
import { FavoriteButton } from "@/components/patterns/FavoriteButton";
import { gaItem, trackEvent } from "@/lib/analytics/ga";
import { Photo } from "@/components/patterns/Photo";
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { recordPlanView } from "@/lib/recentlyViewed";
import { useGoBack } from "@/hooks/useGoBack";
import { useQuery } from "@tanstack/react-query";
import { HomeHeader } from "@/components/layout/HomeHeader";
import { ShareButton } from "@/components/patterns/ShareButton";
import { DetailHeader } from "@/components/patterns/DetailHeader";
import { DesktopHeader } from "@/components/layout/DesktopHeader";
import { BottomNav } from "@/components/layout/BottomNav";
import { PageLoader } from "@/components/ui/spinner";
import { QueryError } from "@/components/patterns/QueryError";
import { YdEmptyState } from "@/components/yd/YdPrimitives";
import { PlanOptionPicker } from "@/components/plans/PlanOptionPicker";
import { MealSelectionPicker, defaultMealsForCount, type MealKey } from "@/components/food/MealSelectionPicker";
import { useProviderItems } from "@/lib/services/providerItems";
import { useCart } from "@/contexts/CartContext";
import {
  CheckIcon, KeyboardArrowLeftIcon, } from "@/components/icons/FigmaIcons";
import { ProviderReviewsBlock, type ProviderReviewService } from "@/components/reviews/ProviderReviewsBlock";
import { findVariant, periodUnit, selectionFor, usePlanOffers, type PlanOffer } from "@/hooks/usePlanOffers";
import { ADD_TO_CART, decideLabel, normalizeUnit } from "@/lib/checkout/ctaLabel";
import { normPeriod } from "@/lib/services/planPeriod";
import { useArchetypeLabel } from "@/hooks/useServiceArchetypes";
import { publicListingHref } from "@/lib/services/providerBridge";
import { planHref, planSegment, providerHref, publicNoOf, wordsAddress } from "@/lib/services/serviceUrls";
import { UniversalPlanCard, type UniversalPlan } from "@/components/patterns/UniversalPlanCard";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthModal } from "@/contexts/AuthModalContext";
import { supabaseDb } from "@/integrations/supabase/client";
import { isUuid } from "@/lib/cart/checkoutRows";
import { fetchPlanMirrorExtras } from "@/lib/plans/planGallery";
import { resolveMonthlyPriceCents, formatFrequencyLabel } from "@/lib/cleaningPlanPricing";
import { formatUSD } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { Check, SearchX, ShoppingCart } from "lucide-react";
import { LinkifiedText } from "@/components/patterns/LinkifiedText";
import { DecisionBar } from "@/components/patterns/DecisionBar";
import { showCartToast } from "@/components/cart/cartToast";
import { DeliveryRow, useOfferDelivery } from "@/components/delivery/DeliveryRow";
import { useSeo, offerJsonLd, breadcrumbJsonLd } from "@/hooks/useSeo";
import { PhotoCarousel } from "@/components/patterns/PhotoCarousel";
import { ProductGallery } from "@/components/patterns/ProductGallery";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { PaymentTermsNote } from "@/components/plans/PaymentTermsNote";
import { countNoun, tr, trx } from "@/lib/tr";

/**
 * The plan, before the till.
 *
 * Cleaning, the beach club and every universal plan used to go from a card in
 * the listing straight into checkout: the first screen after "this looks
 * interesting" asked for a payment method. Food always had a page
 * in between — what you get, what it costs, what the options are — and this is
 * that page for the other three.
 *
 * One route serves all of them (`/plans/:planId`)
 * because the id tells us the table: a universal plan is a `provider_plans`
 * row, a beach plan a `beach_club_plans` row, a cleaning plan a
 * `cleaning_packages` row whose id is text rather than a uuid.
 */

interface ResolvedPlan {
  /** Which table the row came from. */
  source: "cleaning" | "beach" | "food" | "universal";
  /**
   * Which service sells it.
   *
   * The screen used to branch on `source`, so the SAME restaurant offer got a
   * meal picker and an "Add to cart" when it happened to have a legacy twin,
   * and neither when it had been created straight into `provider_plans`. What
   * the customer is buying is a meal plan either way.
   */
  serviceKey?: string | null;
  id: string;
  title: string;
  description: string | null;
  features: string[];
  priceCents: number | null;
  priceUnit: string;
  /** Sold once rather than per period — the button says Buy, not Subscribe. */
  oneTime?: boolean;
  providerId: string | null;
  /** A line the service wants under the title — cleaning's frequency. */
  meta: string | null;
  /** What the plan grants — from the universal row, or a legacy plan's mirror. */
  entitlements?: unknown;
  /** Food buys through its own screen, which is keyed by the legacy provider. */
  legacyProviderId?: string | null;
  /** The plan's own photographs; the provider's are the fallback. */
  gallery?: string[];
}

/**
 * The mirror's half of a legacy plan. Arriving by the mirror's own id hands
 * both over directly; arriving by the canonical legacy id — which every link
 * now carries — means asking for them.
 */
async function mirrorExtras(
  service: string, subjectId: string, gallery: string[], entitlements: unknown,
): Promise<{ gallery: string[]; entitlements: unknown }> {
  if (gallery.length || (Array.isArray(entitlements) && entitlements.length)) {
    return { gallery, entitlements };
  }
  return fetchPlanMirrorExtras(service, subjectId);
}

const asStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && !!v.trim()) : [];


const PlanDetail = () => {
  // /plans/:planId is the address; /services/:archetypeKey/plans/:planId is
  // the old one, still served so its links open (and are then replaced).
  const { archetypeKey: urlArchetype = "", planId = "" } = useParams<{ archetypeKey: string; planId: string }>();
  const [planSearch] = useSearchParams();
  /** Arrived from a business's own mini-site (everysub.net/<slug>). */
  const fromMiniSite = !!planSearch.get("site");
  const navigate = useNavigate();
  const location = useLocation();
  const goBack = useGoBack("/discovery");
  const { isAuthenticated } = useAuth();
  const { openAuthModal } = useAuthModal();

  const planQ = useQuery({
    queryKey: ["plan-detail", planId],
    enabled: !!planId,
    queryFn: async (): Promise<ResolvedPlan | null> => {
      // A cleaning package id is text, so it must never be handed to a uuid
      // column — PostgREST answers that with a 400, not an empty result.
      // Which row this page should speak for.
      //
      // A legacy plan exists twice: in its own table, and mirrored into
      // `provider_plans` so cross-service queries can see it. The mirror is
      // thinner — the beach membership's six amenities and its per-person price
      // live only on the original — so which id a link happened to carry
      // decided which of two different pages the customer got for the same
      // product. A mirror now hands over to what it mirrors.
      // An address of words (beach-club-membership-1042) names the plan by its
      // number; everything below works on ids, so turn it into the row's uuid
      // first. No row by that number — or no numbers yet, before the backend
      // migration — and the segment is tried as an id, as it always was.
      let lookupId = planId;
      const publicNo = publicNoOf(planId);
      if (publicNo !== null) {
        const { data: byNo, error: noError } = await supabaseDb
          .from("provider_plans").select("id").eq("public_no", publicNo).maybeSingle();
        if (!noError && byNo?.id) lookupId = String(byNo.id);
      }
      let subjectId = lookupId;
      // Photographs live on the mirror for every service. Arriving by the
      // mirror's own id hands them over directly; arriving by the canonical
      // legacy id — which is what every link now carries — means asking for
      // them by `source_plan_id`.
      let mirrorGallery: string[] = [];
      let mirrorEntitlements: unknown = null;

      if (isUuid(lookupId)) {
        const { data: universal, error } = await supabaseDb
          .from("provider_plans")
          .select("id, provider_id, name, description, price_cents, period, features, gallery_urls, entitlements, source_service_key, source_plan_id")
          .eq("id", lookupId)
          .maybeSingle();
        if (error) throw error;
        if (universal?.source_service_key && universal.source_plan_id) {
          subjectId = String(universal.source_plan_id);
          // The photographs are the one thing the mirror owns: legacy tables
          // have no image column, so a plan's pictures are saved here for every
          // service. Carry them over rather than losing them in the hand-off.
          mirrorGallery = asStringList(universal.gallery_urls);
          mirrorEntitlements = universal.entitlements;
        } else if (universal) {
          // A universal row still knows its service; only its legacy twin is
          // missing. Food needs the legacy provider id to reach the cart, so
          // resolve it here rather than teaching the cart a second shape.
          let legacyProviderId: string | null = null;
          if (universal.source_service_key === "food" && universal.provider_id) {
            const { data: prov } = await supabaseDb
              .from("providers").select("source_provider_id")
              .eq("id", universal.provider_id).maybeSingle();
            legacyProviderId = (prov as any)?.source_provider_id
              ? String((prov as any).source_provider_id) : null;
          }
          return {
            source: "universal",
            serviceKey: universal.source_service_key ?? null,
            legacyProviderId,
            id: String(universal.id),
            title: universal.name,
            description: universal.description ?? null,
            features: asStringList(universal.features),
            gallery: asStringList(universal.gallery_urls),
            entitlements: universal.entitlements,
            priceCents: universal.price_cents ?? null,
            priceUnit: periodUnit(universal.period),
            oneTime: normPeriod(universal.period) === "one_time",
            providerId: universal.provider_id ? String(universal.provider_id) : null,
            meta: null,
          };
        }

        const { data: food, error: foodError } = await supabaseDb
          .from("food_meal_plans")
          .select("id, name, description, weekly_price_cents, meals_per_day, provider_id, highlights")
          .eq("id", subjectId)
          .maybeSingle();
        if (foodError) throw foodError;
        if (food) {
          // provider_id here is food_providers.id. Ratings, reviews and the
          // offer lookup all key off the UNIVERSAL providers row, so bridge.
          const { data: bridged } = await supabaseDb
            .from("providers")
            .select("id")
            .eq("source_service_key", "food")
            .eq("source_provider_id", food.provider_id)
            .maybeSingle();
          return {
            source: "food",
            ...(await mirrorExtras("food", subjectId, mirrorGallery, mirrorEntitlements)),
            id: String(food.id),
            title: food.name,
            description: food.description ?? null,
            // `highlights` is food's "what's included". The column has always
            // existed and this page always sent an empty list, so a restaurant
            // could fill it in and no customer ever saw it.
            features: asStringList((food as any).highlights),
            priceCents: food.weekly_price_cents ?? null,
            priceUnit: "/ week",
            providerId: bridged?.id ? String(bridged.id) : null,
            legacyProviderId: food.provider_id ? String(food.provider_id) : null,
            meta: food.meals_per_day ? (food.meals_per_day === 1 ? tr("{meals_per_day} meal a day", { meals_per_day: food.meals_per_day }) : tr("{meals_per_day} meals a day", { meals_per_day: food.meals_per_day })) : null,
          };
        }

        const { data: beach, error: beachError } = await supabaseDb
          .from("beach_club_plans")
          .select("id, name, tagline, price_per_person_cents, amenities, owner_provider_id")
          .eq("id", subjectId)
          .maybeSingle();
        if (beachError) throw beachError;
        if (beach) {
          return {
            source: "beach",
            ...(await mirrorExtras("beach", subjectId, mirrorGallery, mirrorEntitlements)),
            id: String(beach.id),
            title: beach.name,
            description: beach.tagline ?? null,
            features: asStringList(beach.amenities),
            priceCents: beach.price_per_person_cents ?? null,
            priceUnit: "/ person / month",
            providerId: beach.owner_provider_id ? String(beach.owner_provider_id) : null,
            meta: null,
          };
        }
      }

      const { data: cleaning, error: cleaningError } = await supabaseDb
        .from("cleaning_packages")
        .select("id, name, description, short_description, features, monthly_price_cents, price_per_cleaning_cents, cleanings_per_month, frequency_unit, frequency_count, custom_frequency_label, owner_provider_id")
        .eq("id", subjectId)
        .maybeSingle();
      if (cleaningError) throw cleaningError;
      if (cleaning) {
        return {
          source: "cleaning",
          ...(await mirrorExtras("cleaning", subjectId, mirrorGallery, mirrorEntitlements)),
          id: String(cleaning.id),
          title: cleaning.name,
          description: cleaning.description ?? cleaning.short_description ?? null,
          features: asStringList(cleaning.features),
          priceCents: resolveMonthlyPriceCents(cleaning as any) ?? null,
          priceUnit: "/ month",
          providerId: cleaning.owner_provider_id ? String(cleaning.owner_provider_id) : null,
          // Computed here, off the row itself: the frequency columns do not
          // survive into the normalised shape, and reading them off it gave
          // "0x per month".
          meta: formatFrequencyLabel(cleaning as any),
        };
      }

      return null;
    },
  });

  const plan = planQ.data ?? null;

  // The home page's "Recently viewed" shelf.
  /**
   * The plan's own id — what favourites, "recently viewed" and the funnel have
   * always stored. Not the URL segment: that is words now.
   */
  const planKey = plan?.id ?? planId;
  useEffect(() => { if (plan) recordPlanView(plan.id); }, [plan]);


  const providerQ = useQuery({
    queryKey: ["plan-detail-provider", plan?.providerId],
    enabled: !!plan?.providerId,
    queryFn: async () => {
      const { data, error } = await supabaseDb
        .from("providers")
        // `*` for `slug` — the business's address in words, for the links back.
        .select("*")
        .eq("id", plan!.providerId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  /**
   * Which service sells the plan. The address no longer says (/plans/…), so
   * the business's row does; an old address's segment is the fallback while
   * it loads.
   */
  const archetypeKey: string =
    (providerQ.data as { archetype_key?: string | null } | null | undefined)?.archetype_key
    ?? (urlArchetype || (plan?.source === "cleaning" ? "cleaning" : plan?.source === "food" ? "food" : ""));

  // The business's sales funnel (lib/funnel).
  useTrackFunnel("plan_view", plan?.providerId, plan?.id);

  // Options come from the offer this plan belongs to — the same bridge the
  // listing card uses, so the chips here match the "from $x" there.
  // All three sources carry the UNIVERSAL provider id (cleaning_packages and
  // beach_club_plans both key owner_provider_id off `providers`), so nothing
  // needs bridging — passing `legacyService` here looked up legacy ids that do
  // not exist and silently returned no offers, which is why the option chips
  // never appeared.
  /**
   * The business's other plans — "More from Elias Cuisine". Top-level, on
   * sale and public only: a variant is part of its offer, not another product.
   */
  const moreQ = useQuery({
    queryKey: ["plan-detail-more", plan?.providerId],
    enabled: !!plan?.providerId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await supabaseDb
        .from("provider_plans")
        // `*` for the address in words (slug, public_no) — see planSegment.
        .select("*")
        .eq("provider_id", plan!.providerId!)
        .eq("status", "active").eq("visibility", "public").is("parent_plan_id", null)
        .order("sort_order", { ascending: true });
      return (data ?? []) as unknown as Array<UniversalPlan & { source_plan_id: string | null; slug?: string | null; public_no?: number | null }>;
    },
  });

  const { offers, offerBySourcePlanId, isLoading: offersLoading } = usePlanOffers(
    plan?.providerId ? [plan.providerId] : [],
  );

  const offer: PlanOffer | null = useMemo(() => {
    if (!plan) return null;
    if (plan.source === "universal") return offers.find((o) => o.id === plan.id) ?? null;
    return offerBySourcePlanId.get(plan.id) ?? null;
  }, [plan, offers, offerBySourcePlanId]);

  /**
   * The words and number this page lives at (beach-club-membership-1042).
   *
   * They belong to the `provider_plans` row that IS the product: the offer
   * when the plan is one combination of it, the plan itself when it is
   * universal, and a legacy plan's mirror otherwise. `select("*")` because the
   * two columns arrive with a backend migration; before it, the row has
   * neither and the page keeps the id it has always used.
   */
  const onVariant = !!offer && !!plan && offer.id !== plan.id;
  const addressTarget: { by: "id" | "source"; value: string; service?: string } | null = !plan ? null
    : onVariant ? { by: "id", value: offer!.id }
    : plan.source === "universal" ? { by: "id", value: plan.id }
    : { by: "source", value: plan.id, service: plan.source };
  const addressQ = useQuery({
    queryKey: ["plan-address", addressTarget?.by, addressTarget?.value],
    enabled: !!addressTarget,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      let q = supabaseDb.from("provider_plans").select("*");
      q = addressTarget!.by === "id"
        ? q.eq("id", addressTarget!.value)
        : q.eq("source_service_key", addressTarget!.service!).eq("source_plan_id", addressTarget!.value);
      const { data } = await q.limit(1).maybeSingle();
      return wordsAddress(data as { slug?: string | null; public_no?: number | null } | null);
    },
  });
  // Wait for the offers too: until they arrive a combination looks like a plan
  // of its own, and the address would hop twice.
  const addressReady = !offersLoading && (!addressTarget || addressQ.isFetched);
  const planWords = addressQ.data ?? null;

  /**
   * The service segment the canonical address uses. The club's plans live
   * wherever the club is filed (Clubs & Sport now, not Lifestyle). Until its
   * row arrives, keep the URL as it is — guessing here bounced the visitor
   * through an old address and back.
   */
  const canonicalKey =
    plan?.source === "beach" ? (providerQ.data?.archetype_key ?? archetypeKey)
    : plan?.source === "cleaning" ? "cleaning"
    : plan?.source === "food" ? "food"
    : (providerQ.data?.archetype_key ?? archetypeKey);
  /**
   * One product, one address.
   *
   * A combination of an offer ("Mon–Fri, 1 meal a day") used to be a page of
   * its own: its legacy id opened the same product with different photos and
   * a different line under the title, and search and the listings linked
   * there while the home page linked to the offer. A variant's address now
   * folds into the offer's, carrying the combination in `?v=` so it opens
   * selected.
   *
   * And the address is words where the plan has them: a uuid, a legacy id or
   * yesterday's words (the plan was renamed) all land on today's words.
   */
  const canonical = !plan ? null
    : planHref(canonicalKey, planWords ?? (onVariant ? offer!.id : plan.id));

  // A shared plan link used to preview as the site's own front page; a search
  // result for it said nothing about the plan. Both read the plan now — and
  // name the one address search engines should keep (rel=canonical).
  const seoPath = canonical;
  useEffect(() => {
    if (!plan) return;
    trackEvent("view_item", {
      currency: "USD",
      value: (plan.priceCents ?? 0) / 100,
      items: [gaItem({ id: String(plan.id), name: offer?.name ?? plan.title, priceCents: plan.priceCents, category: archetypeKey ?? null })],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id]);


  const { addItem: addToCart, has: inCart, count: cartCount } = useCart();
  // Universal offers and meal plans choose their ways; cleaning and the beach do not.
  const choosesWays = !!plan && ((plan.source === "universal" && !plan.serviceKey) || plan.source === "food" || plan.serviceKey === "food");
  const offerDeliveryQ = useOfferDelivery(choosesWays ? plan!.id : null);

  const [selection, setSelection] = useState<Record<string, string>>({});


  // Opening a plan that is one combination of an offer should show that
  // combination selected, not an empty picker.
  // `?v=` names the combination when a link to one variant was folded into
  // the offer's own address (see "One product, one address" below).
  const variantParam = new URLSearchParams(location.search).get("v");
  useEffect(() => {
    if (!offer) { setSelection({}); return; }
    const current = offer.variants.find((v) =>
      (variantParam && (v.id === variantParam || v.sourcePlanId === variantParam)) ||
      (plan?.source === "universal" ? v.id : v.sourcePlanId) === plan?.id);
    setSelection(current ? selectionFor(current) : selectionFor(offer.variants[0] ?? { optionKeys: {} } as never));
  }, [offer, plan, variantParam]);

  const chosen = offer ? findVariant(offer, selection) : null;

  /**
   * Which meals of the day, for food.
   *
   * This used to live on the checkout screen, one scroll below a second copy
   * of everything already on this page. The count comes from the combination
   * the customer just picked — three meals a day means three chips lit.
   */
  /** Meals are a food thing, whichever table the row came from. */
  const isFood = plan?.source === "food" || plan?.serviceKey === "food";
  const mealsPerDay = isFood
    ? Number(chosen?.optionKeys?.meals_per_day ?? selection.meals_per_day ?? 1) || 1
    : 0;
  // What this provider delivers in a day — the picker's options, their names
  // and their order all come from here.
  const { items: providerItems } = useProviderItems(plan?.providerId ?? null);
  const [meals, setMeals] = useState<MealKey[]>([]);
  useEffect(() => {
    if (mealsPerDay > 0) setMeals(defaultMealsForCount(mealsPerDay, providerItems));
  }, [mealsPerDay, providerItems]);

  /** What the customer is actually buying right now. */
  const priceCents = chosen?.priceCents ?? plan?.priceCents ?? null;
  /**
   * And on what terms. A variant may be billed differently from its offer —
   * that is the whole point of a billing-period axis — so the unit beside the
   * price has to come from the chosen combination.
   */
  const priceUnit = (chosen?.period && periodUnit(chosen.period)) || plan?.priceUnit || "";
  const buyableId = chosen
    // Food is written against its legacy plan wherever one exists, because
    // that is what `food_subscriptions.meal_plan_id` points at.
    ? (isFood ? chosen.sourcePlanId ?? chosen.id
      : plan?.source === "universal" ? chosen.id : chosen.sourcePlanId ?? plan?.id ?? "")
    : plan?.id ?? "";

  /**
   * Subscribe goes to the checkout — for every service, food included.
   *
   * Food used to drop the plan in the cart and open it instead, from the days
   * when only the cart could write a meal subscription. The checkout writes it
   * now (subscriptionWriter's food branch, with the meals and a delivery
   * address), so the detour only confused people: one button, two
   * destinations. The meals chosen here ride along in `?meals=` and arrive
   * already picked — nobody is asked twice.
   */
  const checkoutHref = !plan ? "" : (() => {
    const qs = new URLSearchParams();
    if (isFood && meals.length) qs.set("meals", meals.join(","));
    const q = qs.toString();
    return `/checkout/${buyableId}${q ? `?${q}` : ""}`;
  })();

  const subscribe = () => {
    if (!checkoutHref) return;
    if (isAuthenticated) navigate(checkoutHref);
    else openAuthModal("login", checkoutHref);
  };

  /**
   * The URL segment is not always the archetype key (a legacy plan is reached
   * by an old link before its canonical redirect). The provider row knows
   * which archetype it belongs to; ask it.
   */
  const providerArchetype = (providerQ.data as any)?.archetype_key as string | undefined;
  const serviceLabel = useArchetypeLabel(providerArchetype ?? archetypeKey, archetypeKey);

  const categoryKey = (providerQ.data as any)?.category_key as string | undefined;
  const categoryQ = useQuery({
    queryKey: ["plan-detail-category", categoryKey],
    enabled: !!categoryKey,
    queryFn: async () => {
      const { data, error } = await supabaseDb
        .from("service_categories").select("key, label").eq("key", categoryKey!).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  /**
   * A plan shows its own photographs when it has any. Borrowing the
   * provider's gallery made every plan a business sold look like every other
   * one — the same pool photo above three different memberships.
   */
  const gallery = useMemo(() => {
    if (plan?.gallery?.length) return plan.gallery;
    const p: any = providerQ.data;
    if (!p) return [] as string[];
    const list = asStringList(p.gallery_urls);
    return list.length ? list : (p.avatar_url ? [p.avatar_url] : []);
  }, [plan, providerQ.data]);

  /**
   * One plan, one address.
   *
   * A legacy plan carries two ids — its own and its mirror's — and the service
   * has two spellings, so the same membership could be reached at four URLs.
   * Whichever one the visitor arrives on, they end up at the canonical one:
   * the original id under the public service slug. Replace, not push, so Back
   * still leaves the page rather than bouncing between spellings.
   */
  /**
   * What this plan grants, in its own words. An access line says "unlimited
   * access" rather than pretending to a count, and a line with no period of
   * its own inherits the plan's.
   */
  const entitlementLines = useMemo(() => {
    // The chosen combination first: an offer's own line describes the offer,
    // and an offer with variants cannot describe all of them at once — which
    // is how "Mon–Sat, 3 meals a day" came to advertise "5 meals a week".
    const chosenRaw = Array.isArray(chosen?.entitlements) && chosen!.entitlements.length
      ? chosen!.entitlements
      : null;
    const raw = chosenRaw ?? planQ.data?.entitlements;
    const list = readEntitlements({ entitlements: raw });
    return list
      .map((e) => describeEntitlement(e, chosen?.period ?? null))
      .filter((l) => l && !/^Unlimited access$/i.test(l));
  }, [planQ.data, chosen]);

  /**
   * The price per thing — "$9.00 per meal", "$22.25 per cleaning" — from the
   * first counted line of what the plan grants. Access ("unlimited") has no
   * unit price, and neither does a plan that counts nothing.
   */
  const perUnitOf = (ents: unknown, cents: number | null | undefined) => {
    if (typeof cents !== "number" || cents <= 0) return null;
    const line = readEntitlements({ entitlements: ents }).find((e) => typeof e.quantity === "number" && e.quantity > 1 && e.unit && e.unit !== "access");
    return line ? { cents: Math.round(cents / line.quantity!), unit: line.unit } : null;
  };
  const currentUnit = perUnitOf(chosen ? chosen.entitlements : planQ.data?.entitlements, priceCents);
  /** The cheapest unit among the offer's combinations, when it beats this one by 5% or more. */
  const bestDeal = (() => {
    if (!offer || !currentUnit) return null;
    let best: { variant: (typeof offer.variants)[number]; cents: number } | null = null;
    for (const v of offer.variants) {
      if (v.status !== "active") continue;
      const u = perUnitOf(v.entitlements, v.priceCents);
      if (!u || u.unit !== currentUnit.unit) continue;
      if (!best || u.cents < best.cents || (u.cents === best.cents && v.priceCents < best.variant.priceCents)) best = { variant: v, cents: u.cents };
    }
    if (!best || best.cents >= currentUnit.cents * 0.95) return null;
    const label = offer.groups
      .map((g) => g.options.find((o) => o.key === best!.variant.optionKeys[g.key])?.label)
      .filter(Boolean).join(" · ");
    return { variant: best.variant, cents: best.cents, savePct: Math.round((1 - best.cents / currentUnit.cents) * 100), label };
  })();

  /**
   * Where the plan sits, top down — EverySub › service › category › business ›
   * plan — the trail big shops show above a product and search engines print
   * in place of the address. Drawn as schema.org BreadcrumbList; the chips on
   * the page keep their own order (business first) as the design draws them.
   */
  const trail = useMemo(() => {
    if (!plan || !canonical) return [] as Array<{ label: string; href: string }>;
    const prov = providerQ.data as { name?: string; slug?: string | null } | null | undefined;
    const listingHref = publicListingHref(
      plan.source === "cleaning" ? "cleaning" : plan.source === "food" ? "food" : null,
      plan.source === "beach" ? (providerArchetype ?? archetypeKey) : archetypeKey,
    );
    const cat = categoryQ.data as { key: string; label: string } | null | undefined;
    const list: Array<{ label: string; href: string }> = [{ label: tr("EverySub"), href: "/discovery" }];
    if (listingHref && serviceLabel) list.push({ label: serviceLabel, href: listingHref });
    if (listingHref && cat) list.push({ label: cat.label, href: `${listingHref}?category=${encodeURIComponent(cat.key)}` });
    if (prov?.name && plan.providerId) list.push({ label: prov.name, href: providerHref(canonicalKey, prov.slug || plan.providerId) });
    list.push({ label: offer?.name ?? plan.title, href: canonical });
    return list;
  }, [plan, canonical, providerQ.data, categoryQ.data, serviceLabel, providerArchetype, archetypeKey, canonicalKey, offer?.name]);

  useSeo({
    // The offer's name, not the variant's: a tab reading "Mon-Fri: 1 Time"
    // on a page headed "Meal Plan" named the wrong thing.
    title: offer?.name ?? plan?.title ?? null,
    description: plan?.description
      ?? (plan ? `${offer?.name ?? plan.title} on EverySub.` : null),
    path: seoPath,
    image: plan?.gallery?.[0] ?? null,
    type: "product",
    jsonLd: plan && seoPath
      ? {
          "@context": "https://schema.org",
          "@graph": [
            offerJsonLd({
              name: offer?.name ?? plan.title,
              description: plan.description,
              image: plan.gallery?.[0] ?? null,
              priceCents: plan.priceCents,
              url: seoPath,
              providerName: (providerQ.data as { name?: string } | undefined)?.name ?? null,
            }),
            breadcrumbJsonLd(trail),
          ],
        }
      : null,
  });

  if (canonical && addressReady && canonical !== location.pathname) {
    const qs = new URLSearchParams(location.search);
    if (onVariant && !qs.get("v")) qs.set("v", plan!.id);
    const search = qs.toString();
    return <Navigate to={`${canonical}${search ? `?${search}` : ""}`} replace />;
  }

  if (planQ.isLoading) return <PageLoader />;

  if (planQ.isError) {
    return (
      <Shell title={tr("Plan")}>
        <QueryError
          title={tr("Couldn't load this plan")}
          error={planQ.error instanceof Error ? planQ.error.message : undefined}
          onRetry={() => planQ.refetch()}
          retrying={planQ.isFetching}
        />
      </Shell>
    );
  }

  if (!plan) {
    return (
      <Shell title={tr("Not found")}>
        <YdEmptyState
          icon={SearchX}
          title={tr("No such plan")}
          subtitle={tr("It may have been taken off the platform. Browse what's on offer.")}
        />
      </Shell>
    );
  }

  const providerName = (providerQ.data as any)?.name as string | undefined;
  // Studio / 1BR / 2BR are one thing sold three ways: the page is the offer,
  // and the size is a chip. Landing on a variant must not rename the page.
  const title = offer?.name ?? plan.title;
  const description = offer?.description ?? plan.description;
  /** What lands in WhatsApp above the link: who sells it, and what it is. */
  const shareText = [providerName, title].filter(Boolean).join(" · ");
  // The reviews block only knows the four legacy services; a universal plan
  // under one of those archetypes still reviews against it.
  const reviewService: ProviderReviewService | null =
    plan.source === "cleaning" ? "cleaning" :
    plan.source === "beach" ? "beach" :
    plan.source === "food" ? "food" :
    archetypeKey === "cleaning" ? "cleaning" :
    archetypeKey === "food" ? "food" :
    archetypeKey === "entertainment" ? "beach" : null;



  /**
   * The visible trail is the same one search engines get — Home › service ›
   * category › business › plan — printed as a quiet line above the content.
   * The last step is this page, so it is text, not a link; a step that
   * repeats the one before it ("Beach Club › Beach Club") is dropped.
   */
  const breadcrumbs = trail
    .map((c, i) => ({
      label: i === 0 ? tr("Home") : c.label,
      href: i === trail.length - 1 ? undefined : c.href,
    }))
    .filter((c, i, all) => i === 0 || c.label.trim().toLowerCase() !== all[i - 1].label.trim().toLowerCase())
    // The page's own name is the heading right under the trail; printing it
    // twice only made the trail longer than a phone line.
    .slice(0, -1);
  /** Who sells it — named under the heading and linked to their page. */
  const sellerHref = providerName
    ? trail.find((c) => c.label === providerName && c.href !== canonical)?.href
    : undefined;
  // An offer's own price is the cheapest combination; once options are picked
  // the figure below is exact, so "From" only belongs on the unpicked case.
  const showFrom = !!offer && !chosen;

  /**
   * What this button says — one of three things, and nothing else.
   *
   * Food goes to the basket, so it says so and carries no price: the amount is
   * settled at the cart, not here. Everything else pays, and shows what it is
   * about to charge per period. With no price to show — an unpriced plan, or an
   * offer nobody has configured yet — the button falls back to the word for the
   * act itself.
   */
  const unit = normalizeUnit(priceUnit);
  // A hidden (inactive) shop sells nothing: its plan can be looked at — an admin
  // previews it — but not bought.
  const shopStatus = (providerQ.data as { status?: string | null } | null | undefined)?.status;
  const notOnSale = !!shopStatus && !["active", "approved"].includes(shopStatus);
  // One-time when the chosen combination (or the plan itself) is sold once.
  const oneTime = chosen ? normPeriod(chosen.period) === "one_time" : !!plan?.oneTime;
  const ctaLabel = notOnSale ? tr("Not on sale yet") : decideLabel(priceCents, unit, { oneTime, from: showFrom });

  const buyDisabled = notOnSale || (!!offer && !chosen) || (mealsPerDay > 0 && meals.length !== Math.min(mealsPerDay, 3));

  /**
   * Add to cart — the quiet second button, on every plan, and the ONLY way in.
   * It puts the plan aside and stays here; a plan already in the cart says so
   * and opens the cart instead of stacking a second copy.
   */
  const alreadyInCart = !!buyableId && inCart(buyableId);
  const addToCartOnly = () => {
    if (!plan) return;
    if (alreadyInCart) { navigate("/cart"); return; }
    if (isFood) {
      addToCart({
        service: "food", providerId: plan.legacyProviderId ?? "", providerName: providerName ?? "Restaurant",
        planId: buyableId, planName: chosen?.name ?? plan.title, unitPriceCents: priceCents ?? 0,
        periods: 1, mealsPerDay: mealsPerDay || 1, meals,
      } as never, 1);
    } else {
      addToCart({
        service: "plan", providerId: plan.providerId ?? "", providerName: providerName ?? "Provider",
        planId: buyableId, planName: offer?.name && chosen ? `${offer.name} · ${chosen.name}` : (chosen?.name ?? plan.title),
        unitPriceCents: priceCents ?? 0, periods: 1,
      } as never, 1);
    }
    showCartToast({
      name: chosen?.name ?? plan.title, priceCents, cartCount: cartCount + 1,
      onViewCart: () => navigate("/cart"),
    });
  };
  // An offer received only by a visit or a delivery needs the customer's pin,
  // which only its checkout asks for.
  const pinModes = (offerDeliveryQ.data?.modes ?? []);
  const deliveryOnly = pinModes.length > 0 && pinModes.every((m) => m === "on_site" || m === "delivery");
  const cartButton = deliveryOnly ? null : (
    <div className="space-y-1">
      <button
        type="button"
        onClick={addToCartOnly}
        disabled={buyDisabled && !alreadyInCart}
        className="flex w-full items-center justify-center gap-2 rounded-radius-md px-4 py-2.5 text-body font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-40"
      >
        {alreadyInCart
          ? <><Check className="h-4 w-4" />{" "}{tr("In your cart · View cart")}</>
          : <><ShoppingCart className="h-4 w-4" /> {ADD_TO_CART}</>}
      </button>
      {/* Somebody collecting several plans sees the way back to them — the
          cart never opens by itself. */}
      {cartCount > 0 && !alreadyInCart && (
        <button type="button" onClick={() => navigate("/cart")} className="block w-full text-center text-meta text-muted-foreground hover:text-foreground">
          {countNoun(cartCount, "item")}{" "}{tr("in your cart · Check out together")}</button>
      )}
    </div>
  );

  // One button, two places: the bottom bar on a phone, the details column on a laptop.
  const buyButton = (
  <button
    type="button"
    onClick={subscribe}
    disabled={buyDisabled}
    className="w-full rounded-radius-md bg-primary px-4 py-3 text-title font-semibold leading-6 text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
  >
    {/* Three actions, three labels. This button used to word itself
        four ways — "Add to cart · $90.00 / week", "From $79.00 / month",
        "Pay $80.00 / month", "Subscribe" — for what is, from the
        customer's side, the same tap. */}
    {ctaLabel}
  </button>
  );

  return (
    <div className="min-h-screen bg-background pb-[calc(var(--decision-bar-h,120px)+16px)] md:pb-12">
      <DesktopHeader />

      {/* Sticky-then-negative-margin is what lets the photo start at the very
          top and slide away under the controls; the rest of the reasoning
          lives in DetailHeader, which draws this on both detail pages. */}
      <DetailHeader
        title={title}
        centreLabel={serviceLabel}
        onBack={goBack}
        overPhoto
        rightAction={
          <div className="flex items-center">
            <FavoriteButton kind="plan" id={planKey} name={title} className="hover:bg-black/10 md:text-foreground" />
            <ShareButton title={title} text={shareText} className="hover:bg-black/10 md:text-foreground" />
          </div>
        }
      />

      {/*
        The photograph, at every width.

        It used to be `md:hidden` — the hero was drawn as a phone shape, so a
        plan opened on a desktop with no picture of what was being sold, while
        the same plan on a phone led with one. The provider page this is
        reached from has shown the same 280px band on every width all along;
        this is that band, so the two pages stop disagreeing about whether a
        business has a photo.
      */}
      {/* Always the band: the photo, or the standard placeholder. */}
      {/* Phone: the swipeable band. A laptop gets the gallery column below instead. */}
      <div className="md:hidden">
        <PhotoCarousel
          photos={gallery}
          alt={title}
          fallback={
            <div className="relative h-[280px] w-full overflow-hidden rounded-b-radius-lg bg-muted shadow-figma">
              <Photo src={undefined} loading="eager" className="absolute inset-0" />
            </div>
          }
        />
      </div>

      {/*
        Full-bleed on a phone: the design gives the cards no side gutter, so
        the 24px corners meet the screen edge and the 4px gaps are the only
        separation. The page container comes back on a desktop, where a
        1280px-wide card would be unreadable.
      */}
      {/* Laptop: the trail runs above both columns, like a shop's product page. */}
      {breadcrumbs.length > 0 && (
        <div className="hidden md:app-container md:block md:pt-space-6">
          <Breadcrumbs items={breadcrumbs} />
        </div>
      )}
      <main className="pt-1 md:mx-auto md:grid md:max-w-[1280px] md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:items-start md:gap-8 md:px-6 md:pb-space-8 md:pt-space-4">
        {/* Laptop: every photo on the left, held in view while the details scroll. */}
        <ProductGallery photos={gallery} alt={title} className="hidden md:sticky md:top-24 md:block" />

        <div className="flex flex-col gap-1 md:gap-4">
        <section className="space-y-3 rounded-radius-lg bg-card p-4 shadow-figma">
          {breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} className="md:hidden" />}

          <div className="space-y-2">
            {/* Laptop: favourite and share sit beside the name — there is no title bar above. */}
            <div className="flex items-start gap-2">
              <h1 className="min-w-0 flex-1 text-[24px] font-semibold leading-tight tracking-[-0.48px] text-foreground">{title}</h1>
              <div className="-mr-2 -mt-1 hidden shrink-0 items-center md:flex">
                <FavoriteButton kind="plan" id={planKey} name={title} className="text-foreground hover:bg-muted" />
                <ShareButton title={title} text={shareText} className="text-foreground hover:bg-muted" />
              </div>
            </div>
            {providerName && (
              <p className="text-meta leading-4 text-muted-foreground">{tr("by")}{" "}{sellerHref ? (
                  <Link to={sellerHref} className="font-semibold text-foreground underline-offset-2 hover:underline">
                    {providerName}
                  </Link>
                ) : (
                  <span className="font-semibold text-foreground">{providerName}</span>
                )}
                {(providerQ.data as { founding_partner?: boolean } | undefined)?.founding_partner && (
                  <FoundingPartnerBadge className="ml-2 align-middle" />
                )}
              </p>
            )}
            {description && (
              <p className="text-title leading-[22px] text-muted-foreground">
                <LinkifiedText text={description} />
              </p>
            )}
            {plan.meta && (
              <p className="text-meta leading-4 text-muted-foreground">{plan.meta}</p>
            )}
          </div>

          {offer && offer.groups.length > 0 && (
            <PlanOptionPicker offer={offer} selection={selection} onSelect={setSelection} />
          )}

          {currentUnit && (
            <div className="space-y-1.5">
              <p className="text-meta text-muted-foreground">{trx("{cents} per {unit}", { cents: formatUSD(currentUnit.cents), unit: currentUnit.unit })}</p>
              {bestDeal && (
                // A cheaper combination of the same offer, one tap away. A row
                // in the card's inset grey like the tracks above it — the
                // orange is the saving itself, not a tinted box around it.
                <button
                  type="button"
                  onClick={() => setSelection(selectionFor(bestDeal.variant))}
                  className="flex w-full items-center gap-3 rounded-radius-md bg-inset p-2 pr-3 text-left transition-colors hover:bg-segment"
                >
                  <span className="flex h-10 shrink-0 items-center rounded-radius-sm bg-primary px-2.5 text-[14px] font-bold tabular-nums text-primary-foreground">
                    −{bestDeal.savePct}%
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-title font-semibold leading-[22px] text-foreground">{trx("{cents} per {unit}", { cents: formatUSD(bestDeal.cents), unit: currentUnit.unit })}</span>
                    {bestDeal.label && (
                      <span className="block truncate text-meta leading-4 text-muted-foreground">{trx("with {label}", { label: bestDeal.label })}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-title font-semibold text-primary">{tr("Switch")}</span>
                </button>
              )}
            </div>
          )}

          {/* The business's own discounts on this offer (lib/discounts). */}
          {!notOnSale && !!priceCents && (
            <DealPanel
              subject={{ providerId: plan.providerId, id: chosen?.id ?? plan.id, parentId: chosen ? plan.id : null, priceCents }}
              unit={priceUnit || null}
            />
          )}

          {/* The fee each way to pay adds, here rather than on the last step. */}
          {!notOnSale && !!priceCents && (
            <PaymentTermsNote
              priceCents={priceCents}
              oneTime={oneTime}
              pausable={plan.source === "beach" || (plan.source === "universal" && (!plan.serviceKey || plan.serviceKey === "beach"))}
            />
          )}

          {isFood && mealsPerDay > 0 && (
            <MealSelectionPicker
              value={meals}
              onChange={setMeals}
              mealsPerDay={mealsPerDay}
              items={providerItems}
            />
          )}

          {offer && !chosen && (
            <p className="text-meta text-destructive">{tr("That combination isn't offered — pick another.")}</p>
          )}

          {/* How it reaches them, priced for the visitor's own pin, before
              checkout. Universal offers and meal plans. */}
          {choosesWays && (
            <DeliveryRow planId={chosen?.id ?? plan.id} priceCents={priceCents ?? 0} />
          )}
        </section>

        {/* Laptop: the decision sits with the details, not in a bar across the screen. */}
        <section className="hidden space-y-2 rounded-radius-lg bg-card p-4 shadow-figma md:block">
          {buyButton}
          {!notOnSale && cartButton}
        </section>

        {(plan.features.length > 0 || entitlementLines.length > 0) && (
          <section className="space-y-3 rounded-radius-lg bg-card p-4 shadow-figma">
            <h2 className="text-heading font-semibold text-foreground">{tr("What's included")}</h2>
            <ul className="space-y-2">
              {/* What the plan GRANTS comes first and in the plan's own words —
                  "4 cleanings a month", "4 hours a month" — because a package
                  of two things was previously describable only in the feature
                  list, by hand, where nothing enforced it. */}
              {entitlementLines.map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <CheckIcon className="h-[22px] w-[22px] shrink-0 text-primary" />
                  <span className="flex-1 text-title font-semibold leading-[22px] text-foreground">{line}</span>
                </li>
              ))}
              {plan.features.map((f, i) => (
                <li key={i} className="flex items-start gap-2">
                  <CheckIcon className="h-[22px] w-[22px] shrink-0 text-primary" />
                  <span className="flex-1 text-title leading-[22px] text-muted-foreground">{f}</span>
                </li>
              ))}
            </ul>
          </section>
        )}



        {plan.providerId && reviewService && (
          // The block is a bare <section>, so the card padding belongs here —
          // full-bleed left its heading against the screen edge.
          <div className="rounded-radius-lg bg-card p-4 shadow-figma">
            <ProviderReviewsBlock providerId={plan.providerId} service={reviewService} />
          </div>
        )}
        </div>
      </main>

      {/* More from this business — every other product it sells, below the fold. */}
      {(() => {
        const here = new Set([plan.id, offer?.id].filter(Boolean) as string[]);
        const others = (moreQ.data ?? []).filter((p) => !here.has(p.id) && !(p.source_plan_id && here.has(String(p.source_plan_id))));
        const segment = (providerQ.data as { archetype_key?: string | null } | null | undefined)?.archetype_key ?? archetypeKey;
        if (!others.length || !providerName) return null;
        return (
          <section className="mt-1 space-y-3 rounded-radius-lg bg-card p-4 shadow-figma md:mx-auto md:mt-4 md:max-w-[1280px] md:bg-transparent md:px-6 md:shadow-none">
            <h2 className="text-heading font-semibold text-foreground">{trx("More from {providerName}", { providerName })}</h2>
            <div className="grid grid-cols-2 gap-x-2 gap-y-5 md:grid-cols-3 lg:grid-cols-4">
              {others.map((p) => (
                <UniversalPlanCard
                  key={p.id}
                  plan={p}
                  onSubscribe={() => navigate(planHref(segment, planSegment(p)))}
                />
              ))}
            </div>
          </section>
        );
      })()}

      {/* From other businesses — "More from" above already covers this one.
          Not when the visitor came from the business's own mini-site
          (?site=…): that page promised them only this business. */}
      {!fromMiniSite && <UpsellSection
        title={tr("Goes well with this")}
        placement="plan"
        exclude={[planKey, plan.id, offer?.id]}
        excludeProviderId={plan.providerId}
        className="app-container mt-1 py-3 md:mt-4"
        gridClassName="md:grid-cols-2 lg:grid-cols-3"
      />}

      {/*
        The design ends the screen here — no tab bar. A plan page is a decision,
        and the way out is the back arrow or a breadcrumb, both of which are on
        screen. The price rides inside the button rather than beside it: the two
        were one decision pretending to be two.
      */}
      <DecisionBar className="pb-6 md:hidden">
        <div className="px-4 py-2 md:mx-auto md:max-w-[1280px] md:px-6">
          {/* An offer whose variants disagree about price has no single price
              to put in the button, so the range goes above it and the button
              says the one thing it always says. */}
          {buyButton}
          {!notOnSale && <div className="mt-1">{cartButton}</div>}
        </div>
      </DecisionBar>

      {/* The site footer, as on every browsing page (it shows from md up). This
          page draws its own header, so the layout that brings the footer is
          not around it. */}
      <SiteFooter />
    </div>
  );
};

/** The page frame, for the states that have no plan to show. */
function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  const goBack = useGoBack("/discovery");
  return (
    <div className="min-h-screen bg-background pb-24 md:pb-12">
      <DesktopHeader />
      <HomeHeader title={title} showBackButton onBack={goBack} bare />
      <main className="app-container py-space-8">{children}</main>
      <BottomNav />
    </div>
  );
}

export default PlanDetail;
