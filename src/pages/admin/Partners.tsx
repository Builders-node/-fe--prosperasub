import { useMemo, useState } from "react";
import { Award, ExternalLink, Globe, Plus, UserRound } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import SuperAdminLayout from "@/components/admin/SuperAdminLayout";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { fieldClass } from "@/components/ui/input";
import { QueryError } from "@/components/patterns/QueryError";
import { supabaseDb } from "@/integrations/supabase/client";
import { formatUSD } from "@/lib/pricing";
import { isReservedSiteSlug, siteSlugError } from "@/lib/sites/siteSlug";
import { cn } from "@/lib/utils";
import { tr, trx } from "@/lib/tr";

/**
 * Marketing → Partners & sites.
 *
 * Three things the platform grants a business, in one table:
 *   - Founding partner — the badge for the first businesses on EverySub.
 *   - Tier — Free, Pro ($19–29/mo: own page at everysub.net/<name>, no other
 *     businesses on it, WhatsApp button, visit stats) or Pro+ (custom domain).
 *     Billing is by hand for now: set the tier and "paid until" when they pay.
 *   - Site address — the <name> in everysub.net/<name>.
 * Plus staff codes: an employee's code on the counter QR, and their sales.
 *
 * The columns are guarded in the database (migration 20261214120000): a
 * business can't grant itself any of this.
 */
type Tier = "free" | "pro" | "pro_plus";
interface Row {
  id: string; name: string; status: string;
  founding_partner?: boolean; founding_partner_since?: string | null;
  plan_tier?: Tier; pro_until?: string | null; site_slug?: string | null;
}
interface StaffCode { id: string; provider_id: string; code: string; staff_name: string; bonus_cents: number; active: boolean }
interface StaffSales { code: string; staff_name: string; provider_name: string; bonus_cents: number; sales: number; revenue_cents: number }

const TIERS: Array<{ value: Tier; label: string }> = [
  { value: "free", label: "Free" },
  { value: "pro", label: "Pro" },
  { value: "pro_plus", label: "Pro+" },
];

export default function Partners() {
  const qc = useQueryClient();
  const providers = useQuery({
    queryKey: ["admin-partners"],
    queryFn: async () => {
      const { data, error } = await supabaseDb.from("providers")
        .select("*").in("status", ["active", "approved", "draft", "pending"]).order("name");
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  const save = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<Row> }) => {
      const { error } = await supabaseDb.from("providers").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-partners"] }); toast.success(tr("Saved")); },
    onError: (e: Error) => toast.error(/column|does not exist/i.test(e.message)
      ? tr("Apply the growth-kit migration first.")
      : e.message || tr("Could not save")),
  });

  const rows = providers.data ?? [];
  const founding = rows.filter((r) => r.founding_partner).length;
  const pro = rows.filter((r) => r.plan_tier && r.plan_tier !== "free").length;

  return (
    <SuperAdminLayout title={tr("Partners & sites")} subtitle={tr("Founding partners, Pro tier, mini-sites and staff codes")}>
      <section className="rounded-radius-md bg-card">
        <div className="flex flex-col gap-space-2 p-space-6">
          <h3 className="text-panel-title flex items-center gap-space-2"><Award className="h-5 w-5" />{tr("Businesses")}</h3>
          <p className="type-body text-muted-foreground">
            {trx("{founding} founding partners · {pro} on Pro. A Pro business gets everysub.net/<address> with only its own plans, a WhatsApp button and visit stats.", { founding, pro })}
          </p>
        </div>
        {providers.isError ? (
          <div className="p-space-4"><QueryError compact title={tr("Couldn't load businesses")} error={providers.error} onRetry={() => void providers.refetch()} /></div>
        ) : (
          <div className="divide-y divide-border/60">
            {rows.map((r) => <PartnerRow key={r.id} row={r} saving={save.isPending} onSave={(patch) => save.mutate({ id: r.id, patch })} />)}
          </div>
        )}
      </section>

      <StaffCodes providers={rows} />
    </SuperAdminLayout>
  );
}

function PartnerRow({ row, saving, onSave }: { row: Row; saving: boolean; onSave: (p: Partial<Row>) => void }) {
  const [slug, setSlug] = useState(row.site_slug ?? "");
  const [until, setUntil] = useState(row.pro_until ?? "");
  const tier = row.plan_tier ?? "free";
  const slugErr = slug ? siteSlugError(slug) : null;
  const dirty = (slug || null) !== (row.site_slug ?? null) || (until || null) !== (row.pro_until ?? null);
  const live = tier !== "free" && !!row.site_slug && (!row.pro_until || row.pro_until >= new Date().toISOString().slice(0, 10));

  return (
    <div className="flex flex-col gap-3 px-space-5 py-space-4 lg:flex-row lg:items-center">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground">{row.name}</p>
        <p className="text-meta text-muted-foreground">{row.status}{live && <> · <a className="text-primary hover:underline" href={`/${row.site_slug}`} target="_blank" rel="noreferrer">everysub.net/{row.site_slug} <ExternalLink className="inline h-3 w-3" /></a></>}</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Switch
          checked={!!row.founding_partner}
          disabled={saving}
          onCheckedChange={(v) => onSave({ founding_partner: v, founding_partner_since: v ? (row.founding_partner_since ?? new Date().toISOString().slice(0, 10)) : null })}
        />
        {tr("Founding partner")}
      </label>
      <select
        value={tier}
        disabled={saving}
        onChange={(e) => onSave({ plan_tier: e.target.value as Tier })}
        className={cn(fieldClass, "w-[96px]")}
        aria-label={tr("Tier")}
      >
        {TIERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
      </select>
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">everysub.net/</span>
        <input
          value={slug}
          onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40))}
          placeholder={tr("address")}
          aria-invalid={!!slugErr}
          className={cn(fieldClass, "w-[150px]")}
        />
      </div>
      <input
        type="date"
        value={until}
        onChange={(e) => setUntil(e.target.value)}
        title={tr("Pro paid until")}
        className={cn(fieldClass, "w-[150px]")}
      />
      <Button
        size="sm"
        disabled={!dirty || !!slugErr || saving}
        onClick={() => onSave({ site_slug: slug || null, pro_until: until || null })}
      >{tr("Save")}</Button>
      {slugErr && <p className="text-meta text-negative lg:hidden">{slugErr}</p>}
    </div>
  );
}

const newCode = (name: string) =>
  (name.trim().split(/\s+/)[0] || "STAFF").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) +
  Math.floor(10 + Math.random() * 89);

function StaffCodes({ providers }: { providers: Row[] }) {
  const qc = useQueryClient();
  const [providerId, setProviderId] = useState("");
  const [staffName, setStaffName] = useState("");
  const [bonus, setBonus] = useState("2");

  const codes = useQuery({
    queryKey: ["admin-staff-codes"],
    queryFn: async () => {
      const { data, error } = await supabaseDb.from("staff_codes").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as StaffCode[];
    },
  });
  const sales = useQuery({
    queryKey: ["admin-staff-sales"],
    queryFn: async () => {
      const { data, error } = await supabaseDb.rpc("staff_code_sales", {});
      if (error) throw error;
      return (data ?? []) as StaffSales[];
    },
  });
  const salesOf = useMemo(() => new Map((sales.data ?? []).map((s) => [s.code.toUpperCase(), s])), [sales.data]);
  const nameOf = useMemo(() => new Map(providers.map((p) => [p.id, p.name])), [providers]);

  const add = useMutation({
    mutationFn: async () => {
      const cents = Math.round(Number(bonus) * 100);
      if (!providerId || !staffName.trim()) throw new Error(tr("Pick the business and type the person's name."));
      const { error } = await supabaseDb.from("staff_codes").insert({
        provider_id: providerId, staff_name: staffName.trim(), code: newCode(staffName),
        bonus_cents: Number.isFinite(cents) ? Math.max(0, cents) : 200,
      });
      if (error) throw error;
    },
    onSuccess: () => { setStaffName(""); qc.invalidateQueries({ queryKey: ["admin-staff-codes"] }); toast.success(tr("Code created")); },
    onError: (e: Error) => toast.error(e.message || tr("Could not save")),
  });
  const toggle = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabaseDb.from("staff_codes").update({ active }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-staff-codes"] }),
  });

  return (
    <section className="mt-space-4 rounded-radius-md bg-card">
      <div className="flex flex-col gap-space-2 p-space-6">
        <h3 className="text-panel-title flex items-center gap-space-2"><UserRound className="h-5 w-5" />{tr("Staff codes")}</h3>
        <p className="type-body text-muted-foreground">
          {tr("Give a barista or front-desk person a code. Their QR link is everysub.net/…?staff=CODE; every paid order through it counts toward their bonus (last 90 days below).")}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2 px-space-6 pb-space-4">
        <select value={providerId} onChange={(e) => setProviderId(e.target.value)} className={cn(fieldClass, "w-[220px]")} aria-label={tr("Business")}>
          <option value="">{tr("Business…")}</option>
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input value={staffName} onChange={(e) => setStaffName(e.target.value.slice(0, 60))} placeholder={tr("Name, e.g. María")} className={cn(fieldClass, "w-[180px]")} />
        <div className="flex items-center gap-1">
          <span className="text-sm text-muted-foreground">$</span>
          <input type="number" min="0" step="0.5" value={bonus} onChange={(e) => setBonus(e.target.value)} className={cn(fieldClass, "w-[80px]")} aria-label={tr("Bonus per sale")} />
          <span className="text-sm text-muted-foreground">{tr("per sale")}</span>
        </div>
        <Button onClick={() => add.mutate()} loading={add.isPending} className="gap-1.5"><Plus className="h-4 w-4" />{tr("Add")}</Button>
      </div>
      {codes.isError ? (
        <div className="p-space-4"><QueryError compact title={tr("Apply the growth-kit migration first.")} error={codes.error} onRetry={() => void codes.refetch()} /></div>
      ) : (
        <div className="divide-y divide-border/60">
          {(codes.data ?? []).map((c) => {
            const s = salesOf.get(c.code.toUpperCase());
            const owed = (s?.sales ?? 0) * c.bonus_cents;
            return (
              <div key={c.id} className="flex flex-wrap items-center gap-3 px-space-5 py-space-3">
                <span className="w-[110px] font-mono font-semibold text-foreground">{c.code}</span>
                <span className="min-w-[120px] flex-1 text-foreground">{c.staff_name} <span className="text-muted-foreground">· {nameOf.get(c.provider_id) ?? ""}</span></span>
                <span className="text-sm tabular-nums text-muted-foreground">{trx("{n} sales · {owed} bonus", { n: s?.sales ?? 0, owed: formatUSD(owed) })}</span>
                <Switch checked={c.active} onCheckedChange={(v) => toggle.mutate({ id: c.id, active: v })} aria-label={tr("Active")} />
              </div>
            );
          })}
          {codes.data?.length === 0 && <p className="px-space-6 pb-space-6 text-sm text-muted-foreground">{tr("No codes yet.")}</p>}
        </div>
      )}
      <p className="flex items-center gap-1.5 px-space-6 pb-space-6 text-meta text-muted-foreground"><Globe className="h-3.5 w-3.5" />{tr("Sales are orders on the platform's plan checkout marked paid.")}</p>
    </section>
  );
}


