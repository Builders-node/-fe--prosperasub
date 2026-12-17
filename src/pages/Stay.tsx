import { useEffect, useMemo } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { BedDouble, QrCode } from "lucide-react";
import { useSeo } from "@/hooks/useSeo";
import { useAuth } from "@/contexts/AuthContext";
import { BrowseLayout } from "@/components/layout/BrowseLayout";
import { Skeleton } from "@/components/patterns/Skeleton";
import { Photo } from "@/components/patterns/Photo";
import { YdEmptyState } from "@/components/yd/YdPrimitives";
import { Button } from "@/components/ui/button";
import { OfferCard, PlanTile, planIndex, useHomePlans, type HomePlan } from "@/components/discovery/homePlans";
import { businessHref } from "@/lib/services/serviceUrls";
import { roomFrom, showcasePath, trackShowcaseScan, usePublicShowcase, type ShowcaseProvider } from "@/lib/showcases";
import { tr } from "@/lib/tr";

/**
 * `/stay/:slug?room=204` — what a printed QR showcase opens: a welcome line
 * from the place (a hotel room, for a start), and only the offers and
 * businesses picked for it in Admin → QR showcases.
 *
 * Opening it logs the scan (with the room); an order the guest then places
 * with a business on it is charged the showcase's commission — the server
 * decides that from the scan, not this page.
 */
export default function Stay() {
  const { slug = "" } = useParams();
  const { search } = useLocation();
  const room = roomFrom(search);
  const { isAuthenticated } = useAuth();
  const { data: s, isLoading } = usePublicShowcase(slug);
  const { data: plans = [], isLoading: loadingPlans } = useHomePlans();
  const index = useMemo(() => planIndex(plans), [plans]);

  useEffect(() => {
    if (s?.id) trackShowcaseScan(s.id, room, isAuthenticated);
  }, [s?.id, room, isAuthenticated]);

  useSeo({
    title: s?.title ?? (isLoading ? null : tr("Welcome")),
    description: s?.welcome ?? null,
    path: s ? showcasePath(s.slug) : null,
    image: s?.coverUrl ?? null,
  });

  const providers = useMemo(() => new Map((s?.providers ?? []).map((p) => [p.id, p])), [s]);
  const cards = useMemo(() => (s?.items ?? []).map((i) => (
    i.kind === "plan"
      ? (index.get(i.id) ? { kind: "plan" as const, plan: index.get(i.id)! } : null)
      : (providers.get(i.id) ? { kind: "provider" as const, provider: providers.get(i.id)! } : null)
  )).filter((x): x is { kind: "plan"; plan: HomePlan } | { kind: "provider"; provider: ShowcaseProvider } => !!x), [s, index, providers]);

  if (!isLoading && !s) {
    return (
      <BrowseLayout>
        <main className="app-container py-space-6">
          <YdEmptyState
            icon={QrCode}
            title={tr("This code is not active")}
            subtitle={tr("It may have been switched off. You can still browse everything on EverySub.")}
            action={<Button asChild size="sm"><Link to="/discovery">{tr("Browse all plans")}</Link></Button>}
          />
        </main>
      </BrowseLayout>
    );
  }

  return (
    <BrowseLayout>
      {(s?.coverUrl || isLoading) && (
        <div className="md:app-container md:pt-space-3">
          <div className="relative h-[200px] w-full overflow-hidden rounded-b-radius-lg md:h-[280px] md:rounded-radius-lg">
            {isLoading || !s ? <Skeleton className="h-full w-full rounded-none" /> : <Photo src={s.coverUrl} className="h-full w-full object-cover" />}
          </div>
        </div>
      )}

      <main className="app-container space-y-space-5 pb-10 pt-space-4">
        <header className="space-y-2 px-1">
          {s ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {s.placeLabel && <span className="text-meta font-semibold uppercase text-muted-foreground">{s.placeLabel}</span>}
                {room && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-meta font-bold text-primary-foreground">
                    <BedDouble className="h-3.5 w-3.5" />{" "}{tr("Room {room}", { room })}
                  </span>
                )}
              </div>
              <h1 className="text-3xl font-semibold leading-tight text-foreground md:text-4xl">{s.title}</h1>
              {s.welcome && <p className="max-w-[720px] whitespace-pre-line text-title leading-relaxed text-muted-foreground">{s.welcome}</p>}
            </>
          ) : (
            <>
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-9 w-64" />
            </>
          )}
        </header>

        {isLoading || loadingPlans ? (
          <div className="grid grid-cols-2 gap-x-2 gap-y-5 md:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[220px]" />)}
          </div>
        ) : cards.length === 0 ? (
          <YdEmptyState
            icon={QrCode}
            title={tr("Nothing here yet")}
            subtitle={tr("Have a look at everything on EverySub in the meantime.")}
            action={<Button asChild size="sm" variant="secondary"><Link to="/discovery">{tr("Browse all plans")}</Link></Button>}
          />
        ) : (
          <div className="stagger grid grid-cols-2 gap-x-2 gap-y-5 md:grid-cols-4 xl:grid-cols-5">
            {cards.map((c) => c.kind === "plan"
              ? <PlanTile key={`p:${c.plan.id}`} plan={c.plan} />
              : (
                <OfferCard
                  key={`b:${c.provider.id}`}
                  href={businessHref(c.provider.slug || c.provider.id)}
                  photos={[...c.provider.galleryUrls, c.provider.bannerUrl, c.provider.avatarUrl].filter((u): u is string => !!u)}
                  title={c.provider.name}
                  subtitle={c.provider.description ? `· ${c.provider.description.slice(0, 80)}` : null}
                  footer={<span className="text-meta font-semibold text-muted-foreground">{tr("Business")}</span>}
                />
              ))}
          </div>
        )}
      </main>
    </BrowseLayout>
  );
}
