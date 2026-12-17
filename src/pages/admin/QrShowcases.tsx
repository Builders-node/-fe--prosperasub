import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { Building2, ChevronDown, Copy, ExternalLink, Package, Plus, Printer, QrCode, Search, Trash2, X } from "lucide-react";

import SuperAdminLayout from "@/components/admin/SuperAdminLayout";
import { Button } from "@/components/ui/button";
import { Input, fieldClass } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/patterns/Skeleton";
import { Photo } from "@/components/patterns/Photo";
import { QueryError } from "@/components/patterns/QueryError";
import { ImageField } from "@/components/food/ImageField";
import { adminApi } from "@/integrations/supabase/client";
import { formatUSD } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { planIndex, planPhotos, useHomePlans, type HomePlan } from "@/components/discovery/homePlans";
import { useConfirm } from "@/components/patterns/ConfirmDialog";
import { DragHandle, useDragOrder } from "@/hooks/useDragOrder";
import { parseRooms, showcasePath, showcaseUrl, type ShowcaseItem } from "@/lib/showcases";
import { tr } from "@/lib/tr";

/**
 * QR showcases — our own QR codes for hotel rooms (or a reception desk, a
 * villa, a beach bar). Each is a hand-picked set of offers and/or whole
 * businesses at /stay/<address>; the printed code carries the room
 * (?room=204), so a scan, and the order it leads to, is traced to the room.
 *
 * Orders the showcase brought are charged its own commission — normally a bit
 * less than a business's usual rate (the order gets the LOWER of the two) —
 * for as many days after the scan as set here (Edge routes/showcases.ts,
 * migration 20261217120000_qr_showcases).
 */

interface Stats { scans: number; orders: number; revenueCents: number; commissionCents: number; rooms: Array<{ room: string; scans: number; orders: number }> }
interface Showcase {
  id: string; slug: string; title: string; placeLabel: string | null; welcome: string | null; coverUrl: string | null;
  commissionPct: number | null; attributionDays: number; isActive: boolean;
  items: ShowcaseItem[]; stats?: Stats;
}
interface ProviderLite { id: string; name: string; photo: string | null; offers: number }

const KEY = ["admin-showcases"];
const MAX_ITEMS = 60;
const itemKey = (i: ShowcaseItem) => `${i.kind}:${i.id}`;
const keyItem = (k: string): ShowcaseItem => { const [kind, id] = k.split(":"); return { kind: kind as ShowcaseItem["kind"], id }; };

async function call(path: string, method: string, body?: unknown) {
  const { data, error } = await adminApi(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  if (error) throw error;
  return data;
}

/** Live businesses, from the same plan list the site draws from. */
function providersOf(plans: HomePlan[]): ProviderLite[] {
  const m = new Map<string, ProviderLite>();
  for (const p of plans) {
    if (!p.provider) continue;
    const e = m.get(p.provider.id);
    if (e) e.offers += 1;
    else m.set(p.provider.id, { id: p.provider.id, name: p.provider.name, photo: planPhotos(p)[0] ?? null, offers: 1 });
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export default function QrShowcases() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: KEY,
    queryFn: async () => (await call("/admin/showcases", "GET")) as { enabled: boolean; defaultPct: number; rows: Showcase[] },
  });
  const { data: plans = [] } = useHomePlans();
  const index = useMemo(() => planIndex(plans), [plans]);
  const providers = useMemo(() => providersOf(plans), [plans]);
  const rows = data?.rows ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: KEY });

  const [title, setTitle] = useState("");
  const create = useMutation({
    mutationFn: () => call("/admin/showcases", "POST", { title }) as Promise<{ id: string }>,
    onSuccess: (r) => { setTitle(""); setOpen(r?.id ?? null); toast.success(tr("Showcase created — add offers, then switch it on")); refresh(); },
    onError: (e: Error) => toast.error(e.message || tr("Could not create it")),
  });

  return (
    <SuperAdminLayout
      title={tr("QR showcases")}
      subtitle={tr("Our own QR codes for hotel rooms and other places: a hand-picked set of offers, a lower commission on the orders they bring, and cards to print.")}
    >
      {data && !data.enabled && (
        <p className="mb-4 rounded-radius-md bg-card p-4 text-body text-muted-foreground">{tr("QR showcases switch on once the qr_showcases migration is applied to the database.")}</p>
      )}

      <form
        className="mb-4 flex items-end gap-2 rounded-radius-lg bg-card p-4"
        onSubmit={(e) => { e.preventDefault(); if (title.trim()) create.mutate(); }}
      >
        <div className="min-w-0 flex-1">
          <Input inputSize="sm" label={tr("New showcase")} placeholder={tr("e.g. Casa Duna rooms, Pool bar, Villa 3")}
            value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} disabled={data?.enabled === false} />
        </div>
        <Button size="sm" type="submit" loading={create.isPending} disabled={!title.trim() || data?.enabled === false}>
          <Plus className="h-4 w-4" />{" "}{tr("Create")}</Button>
      </form>

      {isLoading ? (
        <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : isError ? (
        <QueryError error={error} onRetry={() => void refetch()} />
      ) : rows.length === 0 ? (
        data?.enabled !== false && (
          <div className="rounded-radius-lg bg-card p-8 text-center">
            <QrCode className="mx-auto mb-3 h-8 w-8 text-muted-foreground/50" />
            <p className="text-title font-semibold text-foreground">{tr("No QR showcases yet")}</p>
            <p className="mx-auto mt-1 max-w-sm text-body text-muted-foreground">{tr("Create one above, pick the offers or businesses guests should see, set the commission, then print a card for every room.")}</p>
          </div>
        )
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <ShowcaseRow key={r.id} s={r} plans={plans} index={index} providers={providers}
              defaultPct={data?.defaultPct ?? 7}
              open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} onChanged={refresh} />
          ))}
        </div>
      )}
    </SuperAdminLayout>
  );
}

function ShowcaseRow({ s, plans, index, providers, defaultPct, open, onToggle, onChanged }: {
  s: Showcase; plans: HomePlan[]; index: Map<string, HomePlan>; providers: ProviderLite[]; defaultPct: number;
  open: boolean; onToggle: () => void; onChanged: () => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => call(`/admin/showcases/${s.id}`, "PATCH", body),
    onSuccess: onChanged,
    onError: (e: Error) => toast.error(e.message || tr("Could not save")),
  });
  const remove = useMutation({
    mutationFn: () => call(`/admin/showcases/${s.id}`, "DELETE"),
    onSuccess: () => { toast.success(tr("Showcase deleted")); onChanged(); },
    onError: (e: Error) => toast.error(e.message || tr("Could not delete")),
  });
  const st = s.stats;
  const rate = s.commissionPct == null ? tr("usual rate") : `${s.commissionPct}%`;

  return (
    <section className={cn("overflow-hidden rounded-radius-lg bg-card", open && "ring-1 ring-border")}>
      {confirmDialog}
      <div className="flex items-center gap-3 p-3">
        <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-expanded={open}>
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-radius-md bg-white p-1.5">
            <QRCodeSVG value={showcaseUrl(s.slug)} size={44} level="L" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-title font-semibold text-foreground">{s.title}</span>
            <span className="block truncate text-meta text-muted-foreground">
              {[s.placeLabel, tr("{n} items", { n: s.items.length }), tr("commission {rate}", { rate }), `/stay/${s.slug}`].filter(Boolean).join(" · ")}
            </span>
            {st && (
              <span className="block truncate text-meta text-muted-foreground">
                {tr("30 days: {scans} scans · {orders} orders · {revenue} · we earned {commission}", {
                  scans: st.scans, orders: st.orders, revenue: formatUSD(st.revenueCents), commission: formatUSD(st.commissionCents),
                })}
              </span>
            )}
          </span>
          <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        <label className="flex shrink-0 items-center gap-2 text-meta text-muted-foreground">
          <Switch checked={s.isActive} onCheckedChange={(v) => patch.mutate({ isActive: v })} aria-label={tr("On")} />
          <span className="hidden w-12 sm:inline">{s.isActive ? tr("On") : tr("Off")}</span>
        </label>
      </div>

      {open && (
        <div className="space-y-6 border-t border-border p-4">
          <Details s={s} saving={patch.isPending} onSave={(b) => patch.mutate(b)} />
          <Money s={s} defaultPct={defaultPct} saving={patch.isPending} onSave={(b) => patch.mutate(b)} />
          <Items s={s} plans={plans} index={index} providers={providers} onChanged={onChanged} />
          <PrintPanel s={s} />
          {st && st.rooms.length > 0 && <Rooms stats={st} />}

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            {s.isActive ? (
              <Button size="sm" variant="secondary" asChild>
                <Link to={showcasePath(s.slug)} target="_blank"><ExternalLink className="h-4 w-4" />{" "}{tr("Open page")}</Link>
              </Button>
            ) : (
              <span className="text-meta text-muted-foreground">{tr("Off: the code opens a “not active” page and no new scans are counted. Switch it on when it is ready.")}</span>
            )}
            <span className="flex-1" />
            <Button size="sm" variant="secondary" loading={remove.isPending}
              onClick={async () => {
                if (await confirm({ title: tr("Delete “{title}”?", { title: s.title }), description: tr("Printed codes stop working. Orders it already brought keep their commission."), confirmLabel: tr("Delete showcase") })) remove.mutate();
              }}>
              <Trash2 className="h-4 w-4" />{" "}{tr("Delete")}</Button>
          </div>
        </div>
      )}
    </section>
  );
}

function Details({ s, saving, onSave }: { s: Showcase; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const init = () => ({ title: s.title, placeLabel: s.placeLabel ?? "", welcome: s.welcome ?? "", slug: s.slug });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [s.title, s.placeLabel, s.welcome, s.slug]); // eslint-disable-line react-hooks/exhaustive-deps
  const body: Record<string, unknown> = {};
  if (f.title.trim() !== s.title) body.title = f.title.trim();
  if ((f.placeLabel.trim() || null) !== s.placeLabel) body.placeLabel = f.placeLabel.trim() || null;
  if ((f.welcome.trim() || null) !== s.welcome) body.welcome = f.welcome.trim() || null;
  if (f.slug.trim() && f.slug.trim() !== s.slug) body.slug = f.slug.trim();
  const dirty = Object.keys(body).length > 0;

  return (
    <div className="grid gap-4 md:grid-cols-[280px_1fr]">
      <ImageField label={tr("Cover (optional)")} value={s.coverUrl ?? ""} onChange={(url) => onSave({ coverUrl: url || null })}
        pathPrefix="showcases" aspectClass="aspect-[16/9] w-full" />
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input inputSize="sm" label={tr("Title")} value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <Input inputSize="sm" label={tr("Place (above the title)")} value={f.placeLabel} maxLength={120}
            placeholder={tr("e.g. Casa Duna · West Bay")} onChange={(e) => setF({ ...f, placeLabel: e.target.value })} />
        </div>
        <Textarea label={tr("Welcome text")} value={f.welcome} maxLength={600} rows={3} showCount
          placeholder={tr("e.g. Welcome! Order breakfast, a boat tour or a massage — we picked the best on the island for you.")}
          onChange={(e) => setF({ ...f, welcome: e.target.value })} />
        <Input inputSize="sm" label={tr("Page address")} value={f.slug} maxLength={60}
          helperText={tr("Changing it breaks codes already printed.")}
          leftIcon={<span className="text-meta text-muted-foreground">/stay/</span>} className="pl-[60px]"
          onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-") })} />
        {dirty && (
          <div className="flex gap-2">
            <Button size="sm" loading={saving} disabled={!f.title.trim()} onClick={() => onSave(body)}>{tr("Save")}</Button>
            <Button size="sm" variant="secondary" onClick={() => setF(init())}>{tr("Cancel")}</Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The rate on the orders it brings, and how long after a scan they count. */
function Money({ s, defaultPct, saving, onSave }: { s: Showcase; defaultPct: number; saving: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [usual, setUsual] = useState(s.commissionPct == null);
  const [pct, setPct] = useState(String(s.commissionPct ?? defaultPct));
  const [days, setDays] = useState(String(s.attributionDays));
  useEffect(() => { setUsual(s.commissionPct == null); setPct(String(s.commissionPct ?? defaultPct)); setDays(String(s.attributionDays)); }, [s.commissionPct, s.attributionDays, defaultPct]);
  const nextPct = usual ? null : Number(pct);
  const pctOk = usual || (Number.isFinite(nextPct) && (nextPct as number) >= 0 && (nextPct as number) <= 50);
  const daysOk = /^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 90;
  const body: Record<string, unknown> = {};
  if (pctOk && nextPct !== s.commissionPct) body.commissionPct = nextPct;
  if (daysOk && Number(days) !== s.attributionDays) body.attributionDays = Number(days);
  const dirty = Object.keys(body).length > 0;

  return (
    <div className="space-y-3 rounded-radius-md bg-background p-4">
      <p className="text-label text-foreground">{tr("Commission on orders from this code")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-32">
          <Input inputSize="sm" type="number" inputMode="decimal" min={0} max={50} step={0.5} label={tr("Rate, %")}
            value={usual ? "" : pct} disabled={usual} onChange={(e) => setPct(e.target.value)}
            errorText={!pctOk ? tr("0–50") : undefined} />
        </div>
        <div className="w-32">
          <Input inputSize="sm" type="number" inputMode="numeric" min={1} max={90} label={tr("Counts for, days")}
            value={days} onChange={(e) => setDays(e.target.value)} errorText={!daysOk ? tr("1–90") : undefined} />
        </div>
        <label className="flex h-10 items-center gap-2 text-body text-foreground">
          <Switch checked={usual} onCheckedChange={setUsual} aria-label={tr("Keep each business's usual rate")} />
          {tr("Keep each business's usual rate")}
        </label>
        {dirty && <Button size="sm" loading={saving} disabled={!pctOk || !daysOk} onClick={() => onSave(body)}>{tr("Save")}</Button>}
      </div>
      <p className="text-meta text-muted-foreground">
        {tr("A guest who scans this code and orders from a business on it within the days set pays the business as usual; we take this rate instead of the business's usual one — whichever is lower. A business's own clients stay at 0%. New showcases start at {defaultPct}%.", { defaultPct })}
      </p>
    </div>
  );
}

/** What guests see: offers and whole businesses, in order, and pickers for both. */
function Items({ s, plans, index, providers, onChanged }: {
  s: Showcase; plans: HomePlan[]; index: Map<string, HomePlan>; providers: ProviderLite[]; onChanged: () => void;
}) {
  const [keys, setKeys] = useState<string[]>(s.items.map(itemKey));
  useEffect(() => setKeys(s.items.map(itemKey)), [s.items]);
  const [tab, setTab] = useState<"plan" | "provider">("plan");
  const [q, setQ] = useState("");
  const save = useMutation({
    mutationFn: (next: string[]) => call(`/admin/showcases/${s.id}/items`, "PUT", { items: next.map(keyItem) }),
    onSuccess: onChanged,
    onError: (e: Error) => toast.error(e.message || tr("Could not save the items")),
  });
  const drag = useDragOrder(keys, setKeys, (next) => save.mutate(next), "rows");
  const provById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers]);
  const needle = q.trim().toLowerCase();
  const full = keys.length >= MAX_ITEMS;
  const add = (k: string) => { const next = [...keys, k]; setKeys(next); save.mutate(next); };

  const availablePlans = plans
    .filter((p) => !keys.includes(`plan:${p.id}`))
    .filter((p) => !needle || `${p.name} ${p.provider?.name ?? ""}`.toLowerCase().includes(needle));
  const availableProviders = providers
    .filter((p) => !keys.includes(`provider:${p.id}`))
    .filter((p) => !needle || p.name.toLowerCase().includes(needle));

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2">
        <p className="text-label text-foreground">{tr("On this showcase")}{" "}
          <span className="text-muted-foreground">{tr("· {n} of {max} · drag to reorder", { n: keys.length, max: MAX_ITEMS })}</span></p>
        <div ref={drag.listRef as React.RefObject<HTMLDivElement>} className="max-h-[420px] space-y-0.5 overflow-y-auto rounded-radius-md bg-background p-1">
          {keys.length === 0 && <p className="p-3 text-meta text-muted-foreground">{tr("Nothing yet. Pick offers or whole businesses on the right.")}</p>}
          {keys.map((k) => {
            const it = keyItem(k);
            const plan = it.kind === "plan" ? index.get(it.id) : undefined;
            const prov = it.kind === "provider" ? provById.get(it.id) : undefined;
            const name = plan?.name ?? prov?.name ?? tr("No longer on sale");
            return (
              <div key={k} data-drag-key={k} className={cn("flex items-center gap-2 rounded-radius-sm py-1.5 pl-0.5 pr-2",
                drag.draggingKey === k && "relative z-10 bg-inset outline outline-1 -outline-offset-1 outline-primary/40")}>
                <DragHandle label={name} {...drag.handleProps(k)} />
                <Photo src={plan ? planPhotos(plan)[0] : prov?.photo} className="h-9 w-9 shrink-0 rounded-radius-sm object-cover" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-semibold text-foreground">{name}</span>
                  <span className="block truncate text-meta text-muted-foreground">
                    {it.kind === "provider"
                      ? tr("Whole business · {n} offers", { n: prov?.offers ?? 0 })
                      : [plan?.provider?.name, plan?.price_cents ? formatUSD(plan.price_cents) : null].filter(Boolean).join(" · ") || tr("Hidden from guests until it is live again")}
                  </span>
                </span>
                <button type="button" aria-label={tr("Remove")} onClick={() => { const next = keys.filter((x) => x !== k); setKeys(next); save.mutate(next); }}
                  className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          {([["plan", tr("Offers"), Package], ["provider", tr("Businesses"), Building2]] as const).map(([k, label, Icon]) => (
            <button key={k} type="button" onClick={() => setTab(k)}
              className={cn("inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-body font-semibold",
                tab === k ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted")}>
              <Icon className="h-4 w-4" />{label}
            </button>
          ))}
        </div>
        <Input inputSize="sm" placeholder={tab === "plan" ? tr("Search by plan or business") : tr("Search businesses")} value={q}
          onChange={(e) => setQ(e.target.value)} leftIcon={<Search className="h-4 w-4" />} aria-label={tr("Search")} />
        <div className="max-h-[372px] space-y-0.5 overflow-y-auto rounded-radius-md bg-background p-1">
          {tab === "plan" ? (
            availablePlans.length === 0 ? <p className="p-3 text-meta text-muted-foreground">{tr("Nothing matches.")}</p>
              : availablePlans.map((p) => (
                <PickRow key={p.id} disabled={full || save.isPending} onClick={() => add(`plan:${p.id}`)}
                  photo={planPhotos(p)[0]} title={p.name}
                  sub={[p.provider?.name, p.price_cents ? formatUSD(p.price_cents) : null].filter(Boolean).join(" · ")} />
              ))
          ) : (
            availableProviders.length === 0 ? <p className="p-3 text-meta text-muted-foreground">{tr("Nothing matches.")}</p>
              : availableProviders.map((p) => (
                <PickRow key={p.id} disabled={full || save.isPending} onClick={() => add(`provider:${p.id}`)}
                  photo={p.photo} title={p.name} sub={tr("{n} offers", { n: p.offers })} />
              ))
          )}
        </div>
      </div>
    </div>
  );
}

function PickRow({ photo, title, sub, disabled, onClick }: { photo: string | null | undefined; title: string; sub: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="flex w-full items-center gap-2 rounded-radius-sm px-2 py-1.5 text-left hover:bg-muted disabled:opacity-50">
      <Photo src={photo} className="h-9 w-9 shrink-0 rounded-radius-sm object-cover" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-semibold text-foreground">{title}</span>
        <span className="block truncate text-meta text-muted-foreground">{sub}</span>
      </span>
      <Plus className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

// ── Print ─────────────────────────────────────────────────────────────────────

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function printCards(s: Showcase, rooms: string[], layout: "sheet" | "single") {
  const labels: Array<string | null> = rooms.length ? rooms : [null];
  const cards = labels.map((room) => {
    const qr = renderToStaticMarkup(<QRCodeSVG value={showcaseUrl(s.slug, room)} size={256} level="M" marginSize={0} />);
    return `<div class="card">
      ${s.placeLabel ? `<div class="place">${esc(s.placeLabel)}</div>` : ""}
      <div class="title">${esc(s.title)}</div>
      ${room ? `<div class="room">Room · Habitación ${esc(room)}</div>` : ""}
      <div class="qr">${qr}</div>
      <div class="cta">Scan to order</div>
      <div class="cta es">Escanea para pedir</div>
      <div class="foot">everysub.net</div>
    </div>`;
  }).join("");
  const css = layout === "sheet"
    ? `@page { size: A4; margin: 8mm; }
       .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0; }
       .card { height: 138mm; border: 1px dashed #bbb; break-inside: avoid; }
       .qr svg { width: 62mm; height: 62mm; }`
    : `@page { size: A6; margin: 6mm; }
       .card { height: 132mm; break-after: page; }
       .qr svg { width: 70mm; height: 70mm; }`;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;";
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(s.title)}</title><style>
    body { margin: 0; font-family: Inter, Arial, sans-serif; color: #000; }
    ${css}
    .card { box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 8mm; }
    .place { font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #555; }
    .title { margin-top: 4px; font-size: 22px; font-weight: 700; }
    .room { margin-top: 6px; font-size: 15px; font-weight: 600; }
    .qr { margin: 14px 0 12px; }
    .cta { font-size: 17px; font-weight: 700; }
    .cta.es { font-weight: 500; color: #333; }
    .foot { margin-top: 10px; font-size: 11px; color: #666; }
  </style></head><body><div class="grid">${cards}</div></body></html>`;
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    win.onafterprint = () => frame.remove();
    win.focus();
    win.print();
  };
  document.body.appendChild(frame);
}

function PrintPanel({ s }: { s: Showcase }) {
  const [roomsText, setRoomsText] = useState("");
  const [layout, setLayout] = useState<"sheet" | "single">("sheet");
  const rooms = useMemo(() => parseRooms(roomsText), [roomsText]);
  const preview = rooms[0] ?? null;
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); toast.success(tr("Link copied")); }
    catch { toast.error(tr("Could not copy the link")); }
  };

  return (
    <div className="flex flex-col gap-4 rounded-radius-md bg-background p-4 sm:flex-row">
      <div className="w-fit shrink-0 rounded-radius-md bg-white p-3">
        <QRCodeSVG value={showcaseUrl(s.slug, preview)} size={148} level="M" />
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        <div>
          <p className="text-label text-foreground">{tr("QR codes to print")}</p>
          <p className="mt-1 break-all text-meta text-muted-foreground">{showcaseUrl(s.slug, preview)}</p>
        </div>
        <Textarea label={tr("Rooms (optional)")} rows={2} value={roomsText} onChange={(e) => setRoomsText(e.target.value)}
          placeholder={tr("e.g. 101-112, 201-212, Reception, Pool bar")} />
        <p className="text-meta text-muted-foreground">
          {rooms.length
            ? tr("{n} cards, one per room — each code carries its room, so you see which room scanned and ordered.", { n: rooms.length })
            : tr("Leave empty for one code without a room (reception, lobby).")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select className={cn(fieldClass, "w-auto")} value={layout} onChange={(e) => setLayout(e.target.value as "sheet" | "single")} aria-label={tr("Layout")}>
            <option value="sheet">{tr("4 cards on an A4 sheet (cut out)")}</option>
            <option value="single">{tr("One card per page (A6)")}</option>
          </select>
          <Button size="sm" onClick={() => printCards(s, rooms, layout)}>
            <Printer className="h-4 w-4" />{" "}{tr("Print")}</Button>
          <Button size="sm" variant="secondary" onClick={() => void copy(showcaseUrl(s.slug, preview))}>
            <Copy className="h-4 w-4" />{" "}{tr("Copy link")}</Button>
        </div>
      </div>
    </div>
  );
}

function Rooms({ stats }: { stats: Stats }) {
  return (
    <div className="space-y-2">
      <p className="text-label text-foreground">{tr("By room, last 30 days")}</p>
      <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-6">
        {stats.rooms.map((r) => (
          <div key={r.room} className="rounded-radius-sm bg-background px-3 py-2">
            <p className="truncate text-body font-semibold text-foreground">{r.room}</p>
            <p className="text-meta text-muted-foreground">{tr("{scans} scans · {orders} orders", { scans: r.scans, orders: r.orders })}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
