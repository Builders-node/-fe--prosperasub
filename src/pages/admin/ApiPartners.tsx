import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookOpen, ChevronDown, Copy, KeyRound, Plug, Plus } from "lucide-react";

import SuperAdminLayout from "@/components/admin/SuperAdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/patterns/Skeleton";
import { QueryError } from "@/components/patterns/QueryError";
import { useConfirm } from "@/components/patterns/ConfirmDialog";
import { adminApi } from "@/integrations/supabase/client";
import { formatUSD } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/tr";

/**
 * API partners — sites, hotels and apps that sell EverySub through the partner
 * API (Edge routes/partner-api.ts, migration 20261218120000_partner_api).
 *
 * Each partner has one key (shown once, on creation or a new key), a ref code
 * that goes on their checkout links (?partner=…), a commission on the paid
 * orders those links bring, and a request limit. Revoking stops the key within
 * a minute and stops crediting new orders.
 */

interface Money { amount: number; cents: number; currency: string }
interface Partner {
  id: string; name: string; refCode: string; commissionPct: number; rateLimitPerMinute: number; keyPrefix: string;
  webhook: { url: string | null; active: boolean }; createdAt: string;
  contactEmail: string | null; status: "active" | "revoked"; lastUsedAt: string | null; notes: string | null;
  orders?: number; paidOrders?: number; paidAmount?: Money; commission?: Money;
}

const KEY = ["admin-api-partners"];

async function call<T = unknown>(path: string, method: string, body?: unknown): Promise<T> {
  const { data, error } = await adminApi(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  if (error) throw error;
  return data as T;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : tr("never"));

function copy(text: string) {
  void navigator.clipboard?.writeText(text).then(() => toast.success(tr("Copied")), () => undefined);
}

export default function ApiPartners() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [freshKey, setFreshKey] = useState<{ name: string; key: string } | null>(null);
  const q = useQuery({ queryKey: KEY, queryFn: () => call<{ data: Partner[] }>("/admin/api-partners", "GET").then((r) => r.data) });

  const create = useMutation({
    mutationFn: () => call<{ data: Partner & { apiKey: string } }>("/admin/api-partners", "POST", { name: name.trim(), commissionPct: 0 }),
    onSuccess: (r) => {
      setName("");
      setFreshKey({ name: r.data.name, key: r.data.apiKey });
      setOpen(r.data.id);
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <SuperAdminLayout
      title={tr("API partners")}
      subtitle={tr("Sites and apps that show and sell EverySub through the API. Each gets a key, a link code and a commission on paid orders their links bring.")}
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to="/developers" target="_blank"><BookOpen className="h-4 w-4" />{" "}{tr("API docs")}</Link>
        </Button>
      </div>

      <form
        className="mb-4 flex items-end gap-2 rounded-radius-lg bg-card p-4"
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}
      >
        <div className="min-w-0 flex-1">
          <Input inputSize="sm" label={tr("New partner")} placeholder={tr("e.g. Sunset Hotel website")} value={name}
            onChange={(e) => setName(e.target.value)} maxLength={120} />
        </div>
        <Button type="submit" size="sm" disabled={!name.trim() || create.isPending}>
          <Plus className="h-4 w-4" />{" "}{tr("Create")}</Button>
      </form>

      {freshKey && (
        <div className="mb-4 space-y-2 rounded-radius-lg border border-primary/40 bg-card p-4">
          <p className="text-label text-foreground">{tr("API key for {name}", { name: freshKey.name })}</p>
          <p className="text-meta text-muted-foreground">{tr("Shown only now. Copy it and send it to the partner privately; if it is lost, make a new one.")}</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-radius-md bg-background px-3 py-2 text-meta">{freshKey.key}</code>
            <Button size="sm" variant="outline" onClick={() => copy(freshKey.key)}><Copy className="h-4 w-4" />{" "}{tr("Copy")}</Button>
            <Button size="sm" variant="ghost" onClick={() => setFreshKey(null)}>{tr("Done")}</Button>
          </div>
        </div>
      )}

      {q.isLoading ? (
        <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : q.isError ? (
        <QueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <div className="rounded-radius-lg bg-card p-8 text-center">
          <Plug className="mx-auto mb-3 h-8 w-8 text-muted-foreground/50" />
          <p className="text-title font-semibold text-foreground">{tr("No API partners yet")}</p>
          <p className="mx-auto mt-1 max-w-sm text-body text-muted-foreground">{tr("Create one above to get a key for a site or app that wants to show and sell EverySub.")}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {q.data.map((p) => (
            <PartnerRow key={p.id} p={p} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)}
              onKey={(key) => setFreshKey({ name: p.name, key })} />
          ))}
        </div>
      )}
    </SuperAdminLayout>
  );
}

function PartnerRow({ p, open, onToggle, onKey }: { p: Partner; open: boolean; onToggle: () => void; onKey: (key: string) => void }) {
  const qc = useQueryClient();
  const [confirm, confirmDialog] = useConfirm();
  const [pct, setPct] = useState(String(p.commissionPct));
  const [limit, setLimit] = useState(String(p.rateLimitPerMinute));
  const [email, setEmail] = useState(p.contactEmail ?? "");
  const [notes, setNotes] = useState(p.notes ?? "");

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => call(`/admin/api-partners/${p.id}`, "PATCH", body),
    onSuccess: () => { toast.success(tr("Saved")); void qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const rotate = useMutation({
    mutationFn: () => call<{ data: { apiKey: string } }>(`/admin/api-partners/${p.id}/rotate-key`, "POST"),
    onSuccess: (r) => { onKey(r.data.apiKey); void qc.invalidateQueries({ queryKey: KEY }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const active = p.status === "active";
  const save = () => {
    const body: Record<string, unknown> = {};
    if (Number(pct) !== p.commissionPct) body.commissionPct = Number(pct);
    if (Number(limit) !== p.rateLimitPerMinute) body.rateLimitPerMinute = Number(limit);
    if (email.trim() !== (p.contactEmail ?? "")) body.contactEmail = email.trim() || null;
    if (notes.trim() !== (p.notes ?? "")) body.notes = notes.trim() || null;
    if (Object.keys(body).length) patch.mutate(body);
  };

  return (
    <section className={cn("overflow-hidden rounded-radius-lg bg-card", open && "ring-1 ring-border", !active && "opacity-70")}>
      {confirmDialog}
      <div className="flex items-center gap-3 p-3">
        <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-expanded={open}>
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-radius-md bg-background"><KeyRound className="h-5 w-5 text-muted-foreground" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-title font-semibold text-foreground">{p.name}</span>
            <span className="block truncate text-meta text-muted-foreground">
              ?partner={p.refCode} · {p.commissionPct}% · {p.keyPrefix}…
            </span>
            <span className="block truncate text-meta text-muted-foreground">
              {tr("{n} paid orders", { n: p.paidOrders ?? 0 })} · {formatUSD(p.paidAmount?.cents ?? 0)} · {tr("commission")} {formatUSD(p.commission?.cents ?? 0)}
            </span>
          </span>
          <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        <label className="flex shrink-0 items-center gap-2 text-meta text-muted-foreground">
          <Switch checked={active} aria-label={tr("Active")}
            onCheckedChange={async (v) => {
              if (!v && !(await confirm({ title: tr("Revoke {name}?", { name: p.name }), description: tr("Their key stops working within a minute and new orders from their links are no longer credited to them."), confirmLabel: tr("Revoke") }))) return;
              patch.mutate({ status: v ? "active" : "revoked" });
            }} />
          <span className="hidden w-14 sm:inline">{active ? tr("Active") : tr("Revoked")}</span>
        </label>
      </div>
      {open && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Input inputSize="sm" type="number" min={0} max={50} step={0.5} label={tr("Commission, %")} value={pct} onChange={(e) => setPct(e.target.value)} />
            <Input inputSize="sm" type="number" min={1} max={100000} label={tr("Requests a minute")} value={limit} onChange={(e) => setLimit(e.target.value)} />
            <div className="sm:col-span-2">
              <Input inputSize="sm" type="email" label={tr("Contact email")} value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          <Textarea rows={2} placeholder={tr("Notes (only admins see them)")} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          <dl className="grid gap-x-6 gap-y-1 text-meta sm:grid-cols-2">
            <div className="flex gap-2"><dt className="text-muted-foreground">{tr("Link code")}</dt><dd className="font-mono">{p.refCode}</dd></div>
            <div className="flex gap-2"><dt className="text-muted-foreground">{tr("Key")}</dt><dd className="font-mono">{p.keyPrefix}…</dd></div>
            <div className="flex gap-2"><dt className="text-muted-foreground">{tr("Last used")}</dt><dd>{when(p.lastUsedAt)}</dd></div>
            <div className="flex gap-2"><dt className="text-muted-foreground">{tr("Webhook")}</dt><dd className="truncate">{p.webhook.url ?? tr("not set")}</dd></div>
            <div className="flex gap-2"><dt className="text-muted-foreground">{tr("Orders")}</dt><dd>{p.orders ?? 0}</dd></div>
          </dl>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button size="sm" onClick={save} disabled={patch.isPending}>{tr("Save")}</Button>
            <Button size="sm" variant="outline" disabled={rotate.isPending || !active}
              onClick={async () => {
                if (await confirm({ title: tr("Make a new key?"), description: tr("The old key stops working within a minute. The partner must switch to the new one."), confirmLabel: tr("New key"), destructive: false })) rotate.mutate();
              }}>
              <KeyRound className="h-4 w-4" />{" "}{tr("New key")}</Button>
          </div>
        </div>
      )}
    </section>
  );
}
