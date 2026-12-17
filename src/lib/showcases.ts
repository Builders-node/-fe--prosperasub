import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { accountApi } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

/**
 * QR showcases (Edge routes/showcases.ts): printed codes — in hotel rooms, for
 * a start — that open /stay/<slug>?room=204, a small storefront with only the
 * offers and businesses an admin picked.
 *
 * The browser only reports the scan, with a per-browser session id. A guest
 * who scans before signing in is handed over on sign-in (ShowcaseCapture), so
 * the order they place later is still traced back to the room. The server
 * decides the commission; nothing here can change it.
 */

export const PUBLIC_ORIGIN = "https://everysub.net";

export type ShowcaseItem = { kind: "plan" | "provider"; id: string };

export interface ShowcaseProvider {
  id: string; name: string; description: string | null;
  avatarUrl: string | null; bannerUrl: string | null; galleryUrls: string[];
  archetypeKey: string | null; slug: string | null;
}

export interface PublicShowcase {
  id: string; slug: string; title: string;
  placeLabel: string | null; welcome: string | null; coverUrl: string | null;
  items: ShowcaseItem[];
  providers: ShowcaseProvider[];
}

export const showcasePath = (slug: string, room?: string | null) =>
  `/stay/${slug}${room ? `?room=${encodeURIComponent(room)}` : ""}`;
export const showcaseUrl = (slug: string, room?: string | null) => `${PUBLIC_ORIGIN}${showcasePath(slug, room)}`;

export function usePublicShowcase(slug: string) {
  return useQuery({
    queryKey: ["showcase", slug],
    enabled: !!slug,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await accountApi(`/showcases/${encodeURIComponent(slug)}`);
      if (error) return null;
      return data as PublicShowcase;
    },
  });
}

const SESSION_KEY = "everysub_showcase_session";
const PENDING_KEY = "everysub_showcase_pending";

function sessionId(): string | null {
  try {
    let id = localStorage.getItem(SESSION_KEY);
    if (!id) {
      id = crypto.randomUUID().replace(/-/g, "");
      localStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

/** The room off the code: short and plain, or nothing. */
export function roomFrom(search: string): string | null {
  const raw = new URLSearchParams(search).get("room")?.trim() ?? "";
  return /^[\p{L}\p{N} ._#-]{1,24}$/u.test(raw) ? raw : null;
}

/** A scan. Fire-and-forget, once per page load. */
const reported = new Set<string>();
export function trackShowcaseScan(showcaseId: string, room: string | null, signedIn: boolean) {
  const key = `${showcaseId}:${room ?? ""}`;
  if (reported.has(key)) return;
  reported.add(key);
  const sid = sessionId();
  if (!signedIn) { try { localStorage.setItem(PENDING_KEY, String(Date.now())); } catch { /* private mode */ } }
  void accountApi(`/showcases/${showcaseId}/visit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: sid, room }),
    keepalive: true,
  }).catch(() => undefined);
}

/**
 * Mounted once, high in the app: a guest who scanned while signed out and
 * signs in (or signs up) later hands those scans to their account.
 */
export function useShowcaseCapture() {
  const { isAuthenticated } = useAuth();
  useEffect(() => {
    if (!isAuthenticated) return;
    let pending: string | null = null;
    try { pending = localStorage.getItem(PENDING_KEY); } catch { /* private mode */ }
    if (!pending) return;
    const sid = sessionId();
    if (!sid) return;
    void accountApi("/showcases/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: sid }),
    }).then(({ error }) => {
      if (!error) { try { localStorage.removeItem(PENDING_KEY); } catch { /* private mode */ } }
    }).catch(() => undefined);
  }, [isAuthenticated]);
}

/**
 * "101-110, 201, Pool bar" → ["101", …, "110", "201", "Pool bar"].
 * Ranges only between two numbers, at most 300 labels.
 */
export function parseRooms(input: string): string[] {
  const out: string[] = [];
  for (const part of input.split(/[,\n;]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = p.match(/^(\d{1,5})\s*[-–]\s*(\d{1,5})$/);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      for (let n = lo; n <= hi && out.length < 300; n++) out.push(String(n).padStart(m[1].length, "0"));
    } else if (/^[\p{L}\p{N} ._#-]{1,24}$/u.test(p)) {
      out.push(p);
    }
    if (out.length >= 300) break;
  }
  return [...new Set(out)];
}
