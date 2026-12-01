import { accountApi } from "@/integrations/supabase/client";

/**
 * Web push opt-in. The server holds the VAPID keys (Edge routes/push.ts);
 * until they are set /push/config says disabled and nothing is offered.
 */
export const PUSH_ASKED_KEY = "es_push_asked";

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function pushConfig(): Promise<{ enabled: boolean; publicKey: string | null }> {
  try {
    const { data } = await accountApi("/push/config");
    const d = data as { enabled?: boolean; publicKey?: string | null } | null;
    return { enabled: !!d?.enabled && !!d?.publicKey, publicKey: d?.publicKey ?? null };
  } catch {
    return { enabled: false, publicKey: null };
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}

/** Asks the browser, subscribes, and stores it on the server. Returns true when on. */
export async function enablePush(publicKey: string): Promise<boolean> {
  if (!pushSupported()) return false;
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return false;
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
  const { error } = await accountApi("/push/subscribe", { method: "POST", body: JSON.stringify(sub.toJSON()) });
  return !error;
}
