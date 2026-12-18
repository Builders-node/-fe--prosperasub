import { Fragment, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";

import { AppContainer } from "@/components/layout/AppContainer";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/patterns/Skeleton";
import { QueryError } from "@/components/patterns/QueryError";
import { EDGE_API_URL } from "@/integrations/supabase/config";
import { cn } from "@/lib/utils";

/**
 * /developers — the EverySub API for partners, drawn from the API's own
 * OpenAPI file (Edge routes/openapi.ts, GET /public/v1/openapi.json), so the
 * page never drifts from what the API does. English only on purpose: it is
 * read by developers, and the examples are code.
 */

type Json = Record<string, any>;
const SPEC_URL = `${EDGE_API_URL}/public/v1/openapi.json`;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const METHOD_STYLE: Record<string, string> = {
  get: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  post: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  put: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  patch: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  delete: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

/** `code` and **bold** inside one line of the spec's description. */
function inline(text: string): ReactNode {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{part.slice(1, -1)}</code>;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i} className="text-foreground">{part.slice(2, -2)}</strong>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text).then(() => toast.success("Copied"), () => undefined);
}

function CodeBlock({ code }: { code: string }) {
  return (
    <div className="group relative">
      <pre className="overflow-x-auto rounded-radius-md bg-zinc-950 p-3 text-[12.5px] leading-relaxed text-zinc-100"><code>{code}</code></pre>
      <button type="button" onClick={() => copy(code)} aria-label="Copy"
        className="absolute right-2 top-2 rounded p-1 text-zinc-400 opacity-0 transition-opacity hover:text-white group-hover:opacity-100">
        <Copy className="h-4 w-4" />
      </button>
    </div>
  );
}

function curlFor(base: string, method: string, path: string, op: Json): string {
  const keyed = !!op.security?.length;
  const example = op.requestBody?.content?.["application/json"]?.examples;
  const body = example ? (Object.values(example)[0] as Json)?.value : undefined;
  const params = (op.parameters ?? []) as Json[];
  const url = base + path.replace(/\{(\w+)\}/g, (_, name) => String(params.find((p) => p.name === name)?.example ?? `{${name}}`));
  const lines = [`curl${method === "get" ? "" : ` -X ${method.toUpperCase()}`} "${url}"`];
  if (keyed) lines.push(`  -H "X-Api-Key: $EVERYSUB_KEY"`);
  if (body) lines.push(`  -H "Content-Type: application/json"`, `  -d '${JSON.stringify(body)}'`);
  return lines.join(" \\\n");
}

function Operation({ base, method, path, op }: { base: string; method: string; path: string; op: Json }) {
  const params = (op.parameters ?? []) as Json[];
  const keyed = !!op.security?.length;
  const tryUrl = method === "get" && !keyed && !path.includes("{") ? base + path : null;
  return (
    <article id={op.operationId} className="scroll-mt-24 rounded-radius-lg bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded px-2 py-0.5 font-mono text-meta font-semibold uppercase", METHOD_STYLE[method])}>{method}</span>
        <code className="break-all text-body font-semibold text-foreground">{path}</code>
        {keyed && <span className="rounded bg-muted px-2 py-0.5 text-meta text-muted-foreground">API key</span>}
        {tryUrl && (
          <a href={tryUrl} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-meta text-primary hover:underline">
            Try it <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
      <p className="mt-2 text-body text-foreground">{op.summary}</p>
      {op.description && <p className="mt-1 text-body text-muted-foreground">{inline(op.description)}</p>}
      {params.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-meta">
            <thead className="text-muted-foreground">
              <tr><th className="py-1 pr-4 font-medium">Parameter</th><th className="py-1 pr-4 font-medium">In</th><th className="py-1 font-medium">Meaning</th></tr>
            </thead>
            <tbody>
              {params.map((p) => (
                <tr key={`${p.in}:${p.name}`} className="border-t border-border align-top">
                  <td className="py-1.5 pr-4 font-mono text-foreground">{p.name}{p.required ? " *" : ""}</td>
                  <td className="py-1.5 pr-4 text-muted-foreground">{p.in}</td>
                  <td className="py-1.5 text-muted-foreground">{inline(String(p.description ?? ""))}{p.example !== undefined ? <> e.g. <code className="rounded bg-muted px-1">{String(p.example)}</code></> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3"><CodeBlock code={curlFor(base, method, path, op)} /></div>
    </article>
  );
}

const QUICK_START = (base: string) => `# 1. What is on sale (no key needed)
curl "${base}/public/v1/products?fields=name,price,url&limit=5"

# 2. Cars free on your dates, priced for them
curl "${base}/public/v1/vehicles?from=2027-01-10&to=2027-01-16&fields=name,quote,url"

# 3. Sell one: a checkout link credited to you (key required)
curl -X POST "${base}/partner/v1/checkout-links" \\
  -H "X-Api-Key: $EVERYSUB_KEY" -H "Content-Type: application/json" \\
  -d '{"vehicle":"1001","from":"2027-01-10","to":"2027-01-16","reference":"ORDER-5531"}'
# → send your customer to data.url; they sign in and pay on EverySub.

# 4. Your sales and commission
curl "${base}/partner/v1/report?from=2027-01-01" -H "X-Api-Key: $EVERYSUB_KEY"`;

const VERIFY = `// Node: check a webhook really came from EverySub
import crypto from "node:crypto";

function verify(rawBody, header, secret) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  const want = crypto.createHmac("sha256", secret).update(\`\${t}.\${rawBody}\`).digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  return fresh && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(v1));
}
// verify(req.rawBody, req.headers["x-everysub-signature"], process.env.EVERYSUB_WEBHOOK_SECRET)`;

export default function Developers() {
  const q = useQuery({
    queryKey: ["openapi"],
    queryFn: async () => {
      const res = await fetch(SPEC_URL);
      if (!res.ok) throw new Error(`The API answered ${res.status}`);
      return (await res.json()) as Json;
    },
    staleTime: 5 * 60_000,
  });
  const spec = q.data;
  const base: string = spec?.servers?.[0]?.url ?? `${EDGE_API_URL}`;
  const groups = useMemo(() => {
    if (!spec) return [];
    return ((spec.tags ?? []) as Json[]).map((tag) => ({
      tag,
      ops: Object.entries(spec.paths as Json).flatMap(([path, item]) =>
        METHODS.filter((m) => (item as Json)[m]?.tags?.includes(tag.name)).map((m) => ({ path, method: m, op: (item as Json)[m] as Json }))),
    })).filter((g) => g.ops.length);
  }, [spec]);

  return (
    <AppContainer className="py-8">
      <div className="mx-auto max-w-4xl space-y-8">
        <header className="space-y-2">
          <p className="text-meta font-medium uppercase tracking-wide text-muted-foreground">Developers</p>
          <h1 className="text-3xl font-bold text-foreground">EverySub API</h1>
          <p className="text-body text-muted-foreground">
            Show what EverySub sells on your site or app, and sell it: memberships, plans and rental cars, with live prices and availability.
            Customers pay on EverySub; you earn a commission on the sales your links bring.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button asChild size="sm" variant="outline"><a href={SPEC_URL} target="_blank" rel="noreferrer">OpenAPI file <ExternalLink className="h-4 w-4" /></a></Button>
          </div>
        </header>

        {q.isLoading ? (
          <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
        ) : q.isError || !spec ? (
          <QueryError error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <>
            <section className="space-y-2 rounded-radius-lg bg-card p-4 text-body text-muted-foreground">
              {String(spec.info?.description ?? "").split("\n").filter(Boolean).map((line, i) => <p key={i}>{inline(line)}</p>)}
              <p>Base URL: <code className="break-all rounded bg-muted px-1">{base}</code></p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-semibold text-foreground">Quick start</h2>
              <CodeBlock code={QUICK_START(base)} />
            </section>

            <nav className="flex flex-wrap gap-x-4 gap-y-1 text-meta">
              {groups.flatMap((g) => g.ops).map(({ op }) => (
                <a key={op.operationId} href={`#${op.operationId}`} className="text-primary hover:underline">{op.summary}</a>
              ))}
            </nav>

            {groups.map(({ tag, ops }) => (
              <section key={tag.name} className="space-y-3">
                <div>
                  <h2 className="text-xl font-semibold text-foreground">{tag.name}</h2>
                  {tag.description && <p className="text-body text-muted-foreground">{tag.description}</p>}
                </div>
                {ops.map(({ path, method, op }) => <Operation key={`${method} ${path}`} base={base} method={method} path={path} op={op} />)}
              </section>
            ))}

            <section className="space-y-3">
              <h2 className="text-xl font-semibold text-foreground">Checking a webhook</h2>
              <p className="text-body text-muted-foreground">
                Every webhook carries <code className="rounded bg-muted px-1">X-EverySub-Signature: t=…,v1=…</code>. Recompute it with your webhook secret over the raw body and compare.
              </p>
              <CodeBlock code={VERIFY} />
            </section>
          </>
        )}
      </div>
    </AppContainer>
  );
}
