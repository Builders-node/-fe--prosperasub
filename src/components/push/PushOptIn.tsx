import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PUSH_ASKED_KEY, enablePush, pushConfig, pushSupported } from "@/lib/push/webPush";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/tr";

/**
 * "Get a notification when…" — offered once, right after a purchase, which is
 * the moment a customer actually wants to hear back (confirmation, the first
 * visit, the renewal). Never on a first visit to the site.
 *
 * Hidden when the browser can't do push, the server has no keys yet, the
 * customer already said yes or no, or they dismissed it before.
 */
export function PushOptIn({ className }: { className?: string }) {
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    if (!pushSupported() || Notification.permission !== "default") return;
    try { if (localStorage.getItem(PUSH_ASKED_KEY)) return; } catch { /* private mode */ }
    let live = true;
    void pushConfig().then((c) => { if (live && c.enabled && c.publicKey) { setKey(c.publicKey); setHidden(false); } });
    return () => { live = false; };
  }, []);

  if (hidden || !key) return null;

  const remember = () => { try { localStorage.setItem(PUSH_ASKED_KEY, new Date().toISOString()); } catch { /* ignore */ } };

  return (
    <section className={cn("flex items-start gap-3 rounded-radius-md bg-card p-4", className)}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-radius-sm bg-primary/15 text-primary">
        <BellRing className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground">{tr("Get notified about this order")}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{tr("When it's confirmed, before each visit, and a day before it renews. No ads.")}</p>
        <div className="mt-3 flex gap-2">
          <Button
            size="sm"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await enablePush(key).catch(() => false);
              setBusy(false);
              remember();
              setHidden(true);
              if (ok) toast.success(tr("Notifications are on"));
            }}
          >{tr("Turn on")}</Button>
          <Button size="sm" variant="ghost" onClick={() => { remember(); setHidden(true); }}>{tr("Not now")}</Button>
        </div>
      </div>
    </section>
  );
}
