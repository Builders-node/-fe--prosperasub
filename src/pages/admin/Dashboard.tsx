import { Link } from "react-router-dom";
import { ArrowUpRight, Car, CheckCircle2, Package } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { toast } from "sonner";
import { changeLabel, fetchPlatformRollup, financeRangeFor, periodFigures, type NormRow } from "@/lib/analytics/platformRollup";
import { PeriodPicker } from "@/components/admin/analytics/PeriodPicker";
import {
  getServiceIndex, serviceLabelOf, serviceOfSale, VEHICLES_KEY, type ServiceIndex,
} from "@/lib/analytics/serviceIndex";
import { resolveCategoryIcon } from "@/lib/services/categoryIcons";
import type { LucideIcon } from "lucide-react";

import { useRollupPeriod } from "@/hooks/useRollupPeriod";
import { supabaseDb } from "@/integrations/supabase/client";
import SuperAdminLayout from "@/components/admin/SuperAdminLayout";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { approvePayment, type ApproveService } from "@/lib/subscriptionApprove";
import { cn } from "@/lib/utils";
import { fetchUsersByIds, customerNameFrom } from "@/lib/admin/customerNames";
import { formatUSD } from "@/lib/pricing";
import { QueryError } from "@/components/patterns/QueryError";
import { YdSectionHeading } from "@/components/yd/YdPrimitives";
import { TabPills } from "@/components/admin/TabPills";
import { PaymentMethodBadge, PaymentReference } from "@/components/admin/PaymentMethodBadge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useState } from "react";
import { adminRoutes } from "@/config/adminRoutes";
import { fetchApplications } from "@/lib/admin/providerApplications";
import { tr, dfLocale } from "@/lib/tr";

/**
 * Admin Overview.
 *
 * Kept intentionally sparse: three headline numbers, four per-service tiles,
 * and the last handful of *distinct* customer actions. The dense per-booking
 * activity feed used to inflate here — five rows for one recurring cleaning
 * subscription — was pure noise; it's replaced by a subscription-level feed.
 *
 * Everything drilling deeper (individual bookings, payment tables, per-user
 * history) lives one click away in Subscriptions / Finance / People.
 */


const serviceIndex = getServiceIndex;

/** The service a sale counts under (Settings → Services), with its icon. */
/** Rows the activity feed shows before "Show more". */
const ACTIVITY_PREVIEW = 5;
type ActivityTab = "awaiting" | "recent";

function serviceView(r: { service: string; provider_id?: string | null }, index: ServiceIndex) {
  const key = serviceOfSale(r, index);
  const icon = index.byKey.get(key)?.icon;
  return {
    key,
    label: serviceLabelOf(key, index),
    icon: key === VEHICLES_KEY ? Car : icon ? resolveCategoryIcon(icon) : Package,
  };
}

interface PendingRow {
  id: string;
  service: ApproveService;
  serviceLabel: string;
  ServiceIcon: LucideIcon;
  userLabel: string;
  amountCents: number;
  createdAt: string;
  method: string | null;
  reference: string | null;
}

/** A row of `subscriptions_unified`, as this page reads it. */
interface UnifiedSubRow {
  id: string;
  service: string;
  provider_id?: string | null;
  user_id: string | null;
  customer_name?: string | null;
  price_cents: number | null;
  paid?: boolean;
  payment_status?: string | null;
  status?: string | null;
  created_at: string;
  payment_method?: string | null;
  payment_reference?: string | null;
}

/**
 * Customer names for unified rows: the account's name, else the name written
 * on the order (food, beach, cars and walk-ins carry one — the view exposes it
 * as `customer_name`). It used to be four lookups into four tables, one per
 * service's idea of where a name lives.
 */
async function unifiedNames(rows: UnifiedSubRow[]): Promise<(r: UnifiedSubRow) => string> {
  // fetchUsersByIds drops ids that `users.id` (a uuid column) can't hold.
  const userMap = await fetchUsersByIds(rows.map((r) => r.user_id).filter(Boolean) as string[]);
  return (r) => customerNameFrom({
    user: r.user_id ? userMap.get(String(r.user_id)) : null,
    customerName: r.customer_name ?? null,
    clientName: null,
    fallback: tr("Customer"),
  });
}

const AdminDashboard = () => {
  const qc = useQueryClient();
  const { userData } = useAuth();
  // Revenue and sales follow the period; users, active and awaiting are "now".
  const [period, setPeriod] = useRollupPeriod("7d");

  const { data: stats, isLoading: statsLoading, isError: statsError, refetch: refetchStats } = useQuery({
    queryKey: ["super-admin-stats-all"],
    queryFn: async () => {
      // Revenue, active and awaiting-payment are counted once, in
      // lib/analytics/platformRollup.ts, and shared with the Analytics page.
      // This used to be a hand-written reduce per service here and another one
      // there; they agreed only for as long as someone kept checking.
      const [usersRes, rollup] = await Promise.all([
        supabaseDb.from("users").select("id", { count: "exact", head: true }).is("deleted_at", null),
        fetchPlatformRollup(),
      ]);

      // One tile per service the admin knows (Settings → Services, plus
      // Vehicles) — not per table the sales happen to be stored in.
      const services = rollup.services.map((s) => ({
        key: s.key,
        label: s.label,
        active: s.active,
        icon: s.key === VEHICLES_KEY ? Car : resolveCategoryIcon(rollup.index.byKey.get(s.key)?.icon ?? null),
      }));

      return {
        users: usersRes.count || 0,
        revenueCents: rollup.totals.revenueCents,
        activeSubs: rollup.totals.active,
        pending: rollup.totals.awaitingPayment,
        services,
        rows: rollup.rows as NormRow[],
      };
    },
  });

  // Awaiting-payment queue — the top daily-friction workflow (admin approves
  // manual-payment subs one by one). Ships as an inline mini-queue so the
  // admin doesn't have to leave the dashboard, click into a filtered list, and
  // navigate a table per approval.
  const { data: pendingQueue = [] } = useQuery<PendingRow[]>({
    queryKey: ["super-admin-pending-queue"],
    queryFn: async () => {
      // One read model instead of three named tables. The old three-way query
      // was blind to a whole population: a sale on any universal-only service
      // (a new archetype, a one-time offer) never reached this queue, so the
      // person who approves payments could not see it existed.
      const { data, error } = await supabaseDb
        .from("subscriptions_unified")
        .select("id, service, provider_id, user_id, customer_name, price_cents, payment_status, status, created_at, payment_method, payment_reference")
        .neq("payment_status", "paid").neq("payment_status", "refunded")
        .not("status", "in", "(cancelled,expired)")
        .order("created_at", { ascending: false })
        .limit(8);
      if (error) throw error;
      const rows = (data ?? []) as UnifiedSubRow[];
      const [nameOf, index] = await Promise.all([unifiedNames(rows), serviceIndex()]);
      return rows.map((r) => {
        const view = serviceView(r, index);
        return {
          id: r.id,
          // Approval writes to the row's own table, so it keeps the source.
          service: (["cleaning", "food", "beach", "plan", "cars"].includes(r.service) ? r.service : "plan") as ApproveService,
          serviceLabel: view.label,
          ServiceIcon: view.icon,
          userLabel: nameOf(r),
          amountCents: Number(r.price_cents) || 0,
          createdAt: r.created_at,
          method: r.payment_method ?? null,
          reference: r.payment_reference ?? null,
        };
      });
    },
    staleTime: 30_000,
  });

  const approve = useMutation({
    mutationFn: async (row: PendingRow) => {
      await approvePayment(row.service, row.id, { adminUserId: userData?.id });
    },
    onSuccess: () => {
      toast.success(tr("Payment approved"));
      // Refresh EVERY dashboard block so metrics + queue update in one go.
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith("super-admin-") });
      qc.invalidateQueries({ queryKey: ["admin-recent-activity-subscriptions"] });
    },
    onError: (e: Error) => toast.error(e.message || tr("Could not approve payment")),
  });

  // Which payment to approve — always through a confirm that shows HOW it was
  // paid. One tap used to turn any pending row into revenue, including a
  // Lightning or PayPal checkout that was abandoned before paying.
  const [approving, setApproving] = useState<PendingRow | null>(null);
  const autoChecked = (m: string | null) => m === "lightning" || m === "onchain" || m === "paypal" || m === "crypto_gateway";

  /**
   * Everything else that is waiting on a person, as counts that open the
   * place to act. Each is hidden at zero, so a quiet day shows nothing here.
   */
  const { data: needs, refetch: refetchNeeds } = useQuery({
    queryKey: ["super-admin-needs-you"],
    staleTime: 30_000,
    queryFn: async () => {
      const today = new Date();
      const inTwo = new Date(today.getTime() + 2 * 86400_000);
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      // A failed count is null, not 0: "nothing waiting" and "could not
      // check" are different answers, and only one of them is safe to ignore.
      const count = async (q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> => {
        const { count: c, error } = await q;
        return error ? null : c ?? 0;
      };
      const [applications, payouts, support, expiring, drafts, ready] = await Promise.all([
        fetchApplications({ status: "pending" }).then((r): number | null => r.length).catch(() => null),
        count(supabaseDb.from("provider_payouts").select("id", { count: "exact", head: true }).in("status", ["requested", "approved"])),
        count(supabaseDb.from("support_messages").select("id", { count: "exact", head: true }).eq("status", "new")),
        count(supabaseDb.from("subscriptions_unified").select("id", { count: "exact", head: true })
          .eq("status", "active").gte("ends_on", iso(today)).lte("ends_on", iso(inTwo))),
        count(supabaseDb.from("providers").select("id", { count: "exact", head: true }).eq("status", "draft")),
        // Owners who pressed "Ready for review" — the next one to put live.
        count(supabaseDb.from("providers").select("id", { count: "exact", head: true })
          .neq("status", "active").not("review_requested_at", "is", null)),
      ]);
      return { applications, payouts, support, expiring, drafts, ready };
    },
  });
  const needAll = [
    { key: "applications", label: tr("Applications to review"), value: needs?.applications ?? 0, href: adminRoutes.superAdminProviderApplications },
    { key: "payouts", label: tr("Payouts to send"), value: needs?.payouts ?? 0, href: `${adminRoutes.superAdminPayments}?tab=payouts` },
    { key: "support", label: tr("New support messages"), value: needs?.support ?? 0, href: adminRoutes.superAdminSupport },
    { key: "expiring", label: tr("Ending in 2 days"), value: needs?.expiring ?? 0, href: "/admin/marketplace/subscriptions?ending=2" },
    { key: "ready", label: tr("Businesses ready to go live"), value: needs?.ready ?? 0, href: `${adminRoutes.superAdminMarketplaceProviders}?status=ready` },
    { key: "drafts", label: tr("Businesses in draft"), value: needs?.drafts ?? 0, href: `${adminRoutes.superAdminMarketplaceProviders}?status=draft` },
  ];
  const needItems = needAll.filter((n) => (n.value ?? 0) > 0);
  const needFailed = needs ? needAll.filter((n) => n.value === null) : [];

  // Subscription-level activity — one row per distinct customer sale, not one
  // row per generated booking. The old feed emitted five identical rows for a
  // recurring cleaning purchase (one per generated cleaning_booking); the whole
  // point of "Recent activity" is that each event is meaningful.
  const {
    data: recentActivity = [],
    isError: activityError,
    error: activityErrorObj,
    refetch: refetchActivity,
  } = useQuery({
    queryKey: ["admin-recent-activity-subscriptions"],
    queryFn: async () => {
      // Same read model as the queue above, unfiltered: the feed's whole job
      // is "every sale, whatever the service", and the unified view is the
      // only place that sentence is true.
      const { data, error } = await supabaseDb
        .from("subscriptions_unified")
        .select("id, service, provider_id, user_id, customer_name, price_cents, paid, created_at")
        .order("created_at", { ascending: false })
        .limit(8);
      if (error) throw error;
      const rows = (data ?? []) as UnifiedSubRow[];
      const [nameOf, index] = await Promise.all([unifiedNames(rows), serviceIndex()]);
      return rows
        .filter((r) => r.created_at)
        .map((r) => {
          const view = serviceView(r, index);
          return {
            id: `${r.service}-${r.id}`,
            Icon: view.icon,
            tone: r.paid ? ("paid" as const) : ("pending" as const),
            label: `${nameOf(r)} — ${view.label}`,
            detail: r.paid ? formatUSD(Number(r.price_cents) || 0) : tr("Awaiting payment"),
            date: r.created_at,
            // This sale, opened — not the whole list.
            href: `/admin/marketplace/subscriptions?order=${encodeURIComponent(r.id)}`,
          };
        });
    },
  });

  const [showAllActivity, setShowAllActivity] = useState(false);
  // Null until the admin picks one: then the queue leads whenever it has
  // rows, and the feed shows once it empties (the tab disappears with it).
  const [activityTab, setActivityTab] = useState<ActivityTab | null>(null);
  const tab: ActivityTab = activityTab === "recent" || pendingQueue.length === 0 ? "recent" : "awaiting";

  const allRows = stats?.rows ?? [];
  const pf = periodFigures(allRows, period);
  const pfByService = (key: string) => periodFigures(allRows.filter((r) => r.service === key), period);

  return (
    <SuperAdminLayout title={tr("Today")} subtitle={tr("What needs you, then how the platform is doing")}>
      {/*
        Written in the platform's own vocabulary rather than an admin dialect —
        see DESIGN.md §3 and §4. Three type sizes carry the page (20 / 16 / 12,
        semibold, negative tracking), hierarchy comes from layered backgrounds
        rather than borders and tints, and a card is 16px.

        The two habits that made this screen read as a different product were a
        tiny uppercase eyebrow standing in for a section title, and rows welded
        into one slab by hairline dividers. Both are gone.
      */}

      {/* What is waiting on a person — first, because it is why you opened this. */}
      {needFailed.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-radius-md bg-card p-3 text-meta">
          <span className="text-foreground">{tr("Could not check:")}{" "}{needFailed.map((n) => n.label.toLowerCase()).join(", ")}.
          </span>
          <Button size="sm" variant="secondary" onClick={() => refetchNeeds()}>{tr("Try again")}</Button>
        </div>
      )}
      {needItems.length > 0 && (
        <section className="mb-8">
          <YdSectionHeading title={tr("Needs you")} />
          <div className="space-y-1 rounded-radius-lg bg-card p-1.5">
            {needItems.map((n) => (
              <Link key={n.key} to={n.href}
                className="flex items-center justify-between gap-3 rounded-radius-md p-3 transition-colors hover:bg-inset">
                <span className="text-title font-semibold text-foreground">{n.label}</span>
                <span className="flex items-center gap-2">
                  <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-body font-semibold tabular-nums text-primary">{n.value}</span>
                  <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Headline metrics. Colour lives on the NUMBER, never on the card: a
          tinted panel is a second background, and this design has one. */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <YdSectionHeading title={tr("How it's going")} className="mb-0" />
        <PeriodPicker value={period} onChange={setPeriod} className="max-w-full" />
      </div>
      {statsError && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-radius-md bg-card p-3 text-meta">
          <span className="text-foreground">{tr("The figures could not load. What you see below is not real data.")}</span>
          <Button size="sm" variant="secondary" onClick={() => refetchStats()}>{tr("Try again")}</Button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <MetricTile loading={statsLoading} label={tr("Revenue")} value={formatUSD(pf.revenueCents)}
          // A calendar month opens Finance on the same month, so the two
          // numbers can be checked against each other.
          href={financeRangeFor(period) ? `/admin/payments?range=${financeRangeFor(period)}` : `/admin/analytics?period=${period}`} change={period === "all" ? undefined : changeLabel(pf.revenueCents, pf.prevRevenueCents)} />
        <MetricTile loading={statsLoading} label={tr("Sales")} value={String(pf.sales)}
          href={`/admin/analytics?period=${period}`} change={period === "all" ? undefined : changeLabel(pf.sales, pf.prevSales)} />
        <MetricTile loading={statsLoading} label={tr("Users")} value={String(stats?.users ?? 0)} href="/admin/users" />
        <MetricTile
          loading={statsLoading}
          label={tr("Awaiting payment")}
          value={String(stats?.pending ?? 0)}
          // The stage, not the raw status: a row can be "active" and unpaid.
          href="/admin/marketplace/subscriptions?stage=pending_payment"
          warning={(stats?.pending ?? 0) > 0}
        />
      </div>

      {/* What happened and what is waiting, as one block with two tabs —
          the same TabPills track as the period picker above. "Awaiting
          payment" leads, because approving inline is the top daily workflow;
          on a quiet day it is simply not offered and the feed shows instead.

          Both tabs are one card of dense rows (the History list's pattern):
          the earlier stacked 64px tiles pushed half a screen of the same
          shape below the fold. An unpaid sale in the feed carries the accent
          on its amount, the same signal the metric tile above uses. */}
      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <TabPills<ActivityTab>
            tabs={[
              ...(pendingQueue.length > 0
                ? [{ value: "awaiting" as const, label: tr("Awaiting payment"), badge: stats?.pending ?? pendingQueue.length }]
                : []),
              { value: "recent" as const, label: tr("Recent activity") },
            ]}
            value={tab}
            onChange={setActivityTab}
          />
          {tab === "recent" && recentActivity.length > 0 && (
            <Link
              to={adminRoutes.superAdminMarketplaceSubscriptions}
              className="shrink-0 text-meta font-medium text-muted-foreground transition-colors hover:text-foreground"
            >{tr("View all")}</Link>
          )}
        </div>
        {tab === "awaiting" ? (
          <>
            <ul className="divide-y divide-border/60 overflow-hidden rounded-radius-md bg-card">
              {pendingQueue.map((row) => {
                const Icon = row.ServiceIcon;
                const d = new Date(row.createdAt);
                return (
                  <li
                    key={`${row.service}-${row.id}`}
                    className="flex items-center gap-3 px-4 py-2.5"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-muted">
                      <Icon className="h-4 w-4 text-muted-foreground" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold leading-5 text-foreground">
                        {row.userLabel} — {row.serviceLabel}
                      </p>
                      <p className="text-meta leading-4 text-muted-foreground">
                        {format(d, d.getFullYear() === new Date().getFullYear() ? "MMM d · h:mm a" : "MMM d, yyyy · h:mm a", { locale: dfLocale })}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-primary">
                      {formatUSD(row.amountCents)}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-8 shrink-0 gap-1.5 px-2.5 text-xs font-semibold sm:px-3"
                      disabled={approve.isPending}
                      onClick={() => setApproving(row)}
                      aria-label={tr("Approve")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{tr("Approve")}</span>
                    </Button>
                  </li>
                );
              })}
            </ul>
            {(stats?.pending ?? 0) > pendingQueue.length && (
              <p className="mt-2 text-center text-meta text-muted-foreground">
                {tr("Awaiting payment · latest {length} of {pending}", { length: pendingQueue.length, pending: stats?.pending })}
              </p>
            )}
          </>
        ) : (
          <>
            {activityError ? (
              /* A quiet day and a failed request are not the same news. */
              <QueryError
                title={tr("Couldn't load recent activity")}
                error={activityErrorObj}
                onRetry={() => void refetchActivity()}
              />
            ) : recentActivity.length === 0 ? (
              <div className="rounded-radius-md bg-card p-8 text-center">
                <p className="text-title font-semibold text-foreground">{tr("No activity yet")}</p>
                <p className="mt-1 text-meta text-muted-foreground">{tr("Sales across every service appear here as they happen.")}</p>
              </div>
            ) : (
              <>
                <ul className="divide-y divide-border/60 overflow-hidden rounded-radius-md bg-card">
                  {(showAllActivity ? recentActivity : recentActivity.slice(0, ACTIVITY_PREVIEW)).map((a: any) => {
                    const Icon = a.Icon;
                    const d = new Date(a.date);
                    return (
                      <li key={a.id}>
                        <Link
                          to={a.href}
                          className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-muted">
                            <Icon className="h-4 w-4 text-muted-foreground" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold leading-5 text-foreground">{a.label}</p>
                            <p className="text-meta leading-4 text-muted-foreground">
                              {format(d, d.getFullYear() === new Date().getFullYear() ? "MMM d · h:mm a" : "MMM d, yyyy · h:mm a", { locale: dfLocale })}
                            </p>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 text-sm font-semibold tabular-nums",
                              a.tone === "pending" ? "text-primary" : "text-foreground",
                            )}
                          >
                            {a.detail}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {recentActivity.length > ACTIVITY_PREVIEW && (
                  <button
                    type="button"
                    onClick={() => setShowAllActivity((v) => !v)}
                    className="mt-2 w-full rounded-radius-md py-2 text-meta font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
                  >
                    {showAllActivity ? tr("Show less") : tr("Show {value} more", { value: recentActivity.length - ACTIVITY_PREVIEW })}
                  </button>
                )}
              </>
            )}
          </>
        )}
      </section>

      <AlertDialog open={!!approving} onOpenChange={(o) => !o && setApproving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("Mark")}{" "}{approving ? formatUSD(approving.amountCents) : ""}{" "}{tr("as paid?")}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>{approving?.userLabel} · {approving?.serviceLabel}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <PaymentMethodBadge method={approving?.method} />
                  {approving?.reference
                    ? <PaymentReference method={approving.method} reference={approving.reference} />
                    : <span className="text-meta">{tr("No payment reference")}</span>}
                </div>
                {approving?.method === "bank_transfer" && (
                  <p className="text-foreground">{tr("Bank transfer or Tigo Money: check that the money is in the account (order code in the description) before approving. The business is told about the order when you approve.")}</p>
                )}
                {approving && autoChecked(approving.method) && (
                  <p className="text-attention">{tr("This method is checked automatically. Approve only if you received the money another way — an abandoned checkout looks exactly like this row.")}</p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (approving) approve.mutate(approving); setApproving(null); }}>{tr("Mark paid")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Per-service breakdown. */}
      <section className="mt-8">
        <YdSectionHeading title={tr("By service")} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(stats?.services ?? []).map((st) => {
            const key = st.key;
            const meta = { label: st.label };
            const sp = pfByService(key);
            const Icon = st.icon;
            return (
              <Link
                key={key}
                to={`/admin/analytics?service=${key}`}
                className="group flex min-w-0 flex-col gap-3 rounded-radius-md bg-card p-4 transition-colors hover:bg-muted/40"
              >
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-muted">
                    <Icon className="h-4 w-4 text-muted-foreground" />
                  </span>
                  <span className="truncate text-title font-semibold text-foreground">
                    {meta.label}
                  </span>
                  <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
                <div className="flex items-end justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-heading font-semibold tabular-nums text-foreground">
                      {formatUSD(sp.revenueCents)}
                    </p>
                    <p className="text-meta text-muted-foreground">{tr("Revenue")}</p>
                  </div>
                  <div className="min-w-0 text-right">
                    <p className="text-heading font-semibold tabular-nums text-foreground">
                      {st?.active ?? 0}
                    </p>
                    <p className="text-meta text-muted-foreground">{tr("Active")}</p>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </SuperAdminLayout>
  );
};


function MetricTile({
  label, value, href, accent, warning, className, change, loading,
}: {
  loading?: boolean;
  label: string;
  value: string;
  href: string;
  accent?: boolean;
  warning?: boolean;
  className?: string;
  change?: { text: string; up: boolean } | null;
}) {
  return (
    <Link
      to={href}
      className={cn(
        "group flex min-w-0 flex-col gap-1 rounded-radius-md bg-card p-4 transition-colors hover:bg-muted/40",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span className="truncate text-meta text-muted-foreground">{label}</span>
        <ArrowUpRight className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      {loading ? (
        // A skeleton, not "$0": zero is a real answer and must not flash.
        <span className="my-1 block h-7 w-24 animate-pulse rounded-radius-sm bg-muted" aria-label={tr("Loading")} />
      ) : (
        <p
          className={cn(
            "text-[28px] font-semibold leading-tight tabular-nums tracking-[-0.6px]",
            accent || warning ? "text-primary" : "text-foreground",
          )}
        >
          {value}
        </p>
      )}
      {!loading && change !== undefined && (
        <p className={cn("text-meta", change ? (change.up ? "text-positive" : "text-negative") : "text-muted-foreground")}>
          {change ? tr("{text} vs previous", { text: change.text }) : tr("No earlier sales")}
        </p>
      )}
    </Link>
  );
}

export default AdminDashboard;
