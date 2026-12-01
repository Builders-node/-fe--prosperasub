import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { MapPin, MessageCircle, Clock } from "lucide-react";
import { supabaseDb } from "@/integrations/supabase/client";
import { Photo } from "@/components/patterns/Photo";
import { UniversalPlanCard, type UniversalPlan } from "@/components/patterns/UniversalPlanCard";
import { FoundingPartnerBadge } from "@/components/provider/FoundingPartnerBadge";
import { LinkifiedText } from "@/components/patterns/LinkifiedText";
import { Spinner } from "@/components/ui/spinner";
import { useSeo } from "@/hooks/useSeo";
import { trackFunnel } from "@/lib/funnel";
import { isReservedSiteSlug } from "@/lib/sites/siteSlug";
import NotFound from "./NotFound";
import { tr } from "@/lib/tr";

/**
 * A Pro business's own page: everysub.net/<slug>.
 *
 * Only this business — no other businesses, no discovery, no upsells — so the
 * owner can put the link in their Instagram bio and on their counter and send
 * people to it without sending them to their neighbours. A WhatsApp button,
 * the plans, and checkout through EverySub as usual. Visits and WhatsApp taps
 * are counted in the business's funnel (site_view, whatsapp_click).
 *
 * Live only while the business is on Pro or Pro+ and paid up (pro_until);
 * otherwise the address is a plain 404, the same as an unknown one.
 */
interface SiteProvider {
  id: string; name: string; description: string | null; avatar_url: string | null; banner_url: string | null;
  location: string | null; working_hours: unknown; contact_phone: string | null; status: string;
  founding_partner?: boolean; plan_tier?: string; pro_until?: string | null; site_slug?: string | null;
  site_settings?: { headline?: string; whatsapp?: string; accent?: string } | null;
  gallery_urls?: unknown;
}

const today = () => new Date().toISOString().slice(0, 10);

function waLink(phone: string, text: string) {
  const digits = phone.replace(/[^0-9]/g, "");
  // Honduran numbers are 8 digits; add the country code when it is missing.
  const full = digits.length === 8 ? `504${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

function hoursText(h: unknown): string | null {
  if (typeof h === "string") return h.trim() || null;
  if (h && typeof h === "object" && typeof (h as { text?: unknown }).text === "string") return (h as { text: string }).text;
  return null;
}

export default function MiniSite() {
  const { siteSlug = "" } = useParams<{ siteSlug: string }>();
  const navigate = useNavigate();
  const slug = siteSlug.toLowerCase();
  const valid = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) && !isReservedSiteSlug(slug);

  const { data: provider, isLoading } = useQuery({
    queryKey: ["mini-site", slug],
    enabled: valid,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabaseDb.from("providers").select("*").eq("site_slug", slug).maybeSingle();
      if (error) return null; // column missing before the migration: just a 404
      const p = data as SiteProvider | null;
      if (!p || (p.status !== "active" && p.status !== "approved")) return null;
      if (!p.plan_tier || p.plan_tier === "free") return null;
      if (p.pro_until && p.pro_until < today()) return null;
      return p;
    },
  });

  const { data: plans = [] } = useQuery({
    queryKey: ["mini-site-plans", provider?.id],
    enabled: !!provider?.id,
    queryFn: async () => {
      const { data, error } = await supabaseDb.from("provider_plans").select("*")
        .eq("provider_id", provider!.id).eq("status", "active").eq("visibility", "public")
        .is("parent_plan_id", null).order("sort_order", { ascending: true });
      if (error) throw error;
      return (data ?? []) as UniversalPlan[];
    },
  });

  useSeo({
    title: provider ? `${provider.name} · Plans & subscriptions` : tr("EverySub"),
    description: provider?.description?.slice(0, 160) ?? undefined,
    path: `/${slug}`,
    image: provider?.banner_url ?? provider?.avatar_url ?? undefined,
  });

  useEffect(() => {
    if (provider?.id) trackFunnel("site_view", provider.id);
  }, [provider?.id]);

  if (!valid) return <NotFound />;
  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  if (!provider) return <NotFound />;

  const phone = provider.site_settings?.whatsapp || provider.contact_phone || "";
  const hours = hoursText(provider.working_hours);
  const photos = Array.isArray(provider.gallery_urls)
    ? (provider.gallery_urls as unknown[]).filter((u): u is string => typeof u === "string")
    : undefined;
  const open = (id: string) => navigate(`/plans/${id}?site=${encodeURIComponent(slug)}`);

  return (
    <div className="min-h-screen bg-background">
      <div className="relative h-44 w-full overflow-hidden bg-inset md:h-64">
        {provider.banner_url && <img src={provider.banner_url} alt="" className="h-full w-full object-cover" />}
      </div>
      <main className="mx-auto max-w-3xl px-4 pb-28">
        <section className="relative pb-4">
          <Photo
            src={provider.avatar_url}
            alt=""
            label={provider.name.slice(0, 2).toUpperCase()}
            className="relative -mt-10 h-20 w-20 rounded-full border-4 border-background object-cover md:h-24 md:w-24"
          />
          <h1 className="mt-2 text-[28px] font-semibold leading-tight text-foreground md:text-[34px]">{provider.name}</h1>
          {provider.founding_partner && <FoundingPartnerBadge className="mt-2" />}
          {provider.site_settings?.headline && (
            <p className="mt-2 text-title text-foreground">{provider.site_settings.headline}</p>
          )}
          {provider.description && (
            <p className="mt-2 text-body text-muted-foreground"><LinkifiedText text={provider.description} /></p>
          )}
          <div className="mt-3 flex flex-col gap-1 text-sm text-muted-foreground">
            {provider.location && <span className="flex items-center gap-1.5"><MapPin className="h-4 w-4" />{provider.location}</span>}
            {hours && <span className="flex items-center gap-1.5"><Clock className="h-4 w-4" />{hours}</span>}
          </div>
        </section>

        <h2 className="mb-3 mt-2 text-heading font-semibold text-foreground">{tr("Plans")}</h2>
        {plans.length === 0 ? (
          <p className="rounded-radius-md bg-inset p-4 text-sm text-muted-foreground">{tr("New plans are on their way. Write to us on WhatsApp in the meantime.")}</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {plans.map((p) => <UniversalPlanCard key={p.id} plan={p} onSubscribe={open} photos={photos} />)}
          </div>
        )}

        <p className="mt-10 text-center text-meta text-muted-foreground">
          {tr("Secure checkout by")}{" "}<a href="/discovery" className="font-semibold text-foreground hover:underline">EverySub</a>
        </p>
      </main>

      {phone && (
        <a
          href={waLink(phone, `Hi ${provider.name}! I saw your plans on everysub.net/${slug}`)}
          target="_blank"
          rel="noreferrer"
          onClick={() => trackFunnel("whatsapp_click", provider.id)}
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-[#25D366] px-5 py-3.5 font-semibold text-white shadow-figma"
        >
          <MessageCircle className="h-5 w-5" />WhatsApp
        </a>
      )}
    </div>
  );
}
