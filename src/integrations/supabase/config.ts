/**
 * Where this app talks to.
 *
 * Split out of client.ts so the session layer can have the API's address
 * without importing the 1,500-line Supabase wrapper that sits below it — the
 * two were only ever in one file because everything was.
 */
const resolveApiUrl = () => {
  const configuredUrl = import.meta.env.VITE_API_URL?.trim();
  const fallbackUrl = "http://127.0.0.1:8082";

  if (configuredUrl && !configuredUrl.includes("127.0.0.1") && !configuredUrl.includes("localhost")) {
    return configuredUrl;
  }

  if (typeof window !== "undefined") {
    const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);
    if (!isLocalHost) {
      return "https://api.prosperasub.com";
    }
  }

  return configuredUrl || fallbackUrl;
};

export const API_URL = resolveApiUrl();

/**
 * The address put into anything that leaves the browser — emails, admin
 * notifications, shared links, the access QR. Always the live site, even when
 * the action was taken on dev.everysub.net: a real person must never be sent
 * to the test copy. Only a local dev server keeps its own origin, so links can
 * be tried on a laptop. Sign-in redirects do NOT use this — they must come
 * back to the site the person is on.
 */
export const PUBLIC_SITE_URL = "https://everysub.net";
export function publicSiteUrl(): string {
  if (typeof window !== "undefined" && ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname)) {
    return window.location.origin;
  }
  return PUBLIC_SITE_URL;
}

export const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string) ||
  "https://igbytraidldkhhamsfdo.supabase.co";

export const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string) ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlnYnl0cmFpZGxka2hoYW1zZmRvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk5OTQxMzEsImV4cCI6MjA5NTU3MDEzMX0.VbaT7LMvtwswdfyDZI1rWkZtKSC0ICBDHeVbO4hLJeI";

/**
 * The NestJS API is moving into Supabase one endpoint at a time
 * (backend/supabase/functions/api). A path listed here is served by the Edge
 * Function; everything else still goes to API_URL. Moving an endpoint is adding
 * its pattern here once the Edge route is deployed and checked — and moving it
 * back is deleting the line.
 */
// The dev branch builds with VITE_EDGE_API_URL pointing at the `api-dev` copy
// of the function (Vercel Preview env), so backend changes are tried there
// before `api` — production — is redeployed.
export const EDGE_API_URL =
  (import.meta.env.VITE_EDGE_API_URL as string | undefined)?.trim() || `${SUPABASE_URL}/functions/v1/api`;

const EDGE_ROUTES: RegExp[] = [
  /^\/health$/,
  /^\/analytics\/(summary|revenue)$/,
  /^\/support\/messages$/,
  /^\/admin\/support\/messages(\/[^/]+)?$/,
  // Both halves of the access QR move together: the Edge verify secret is not Nest's.
  /^\/verify\/token$/,
  /^\/verify-access$/,
  /^\/account\/locations(\/[^/]+(\/default)?)?$/,
  // PayPal auto-renew (Edge only — Nest never had it).
  /^\/payments\/paypal\/subscription\/config$/,
  /^\/payments\/paypal\/subscriptions(\/[^/]+\/activate)?$/,
  /^\/account\/subscriptions\/[^/]+\/auto-renew\/cancel$/,
  // Cancel/resume moved with it: for a PayPal-renewed membership they must
  // suspend/re-activate PayPal billing too.
  /^\/account\/(cleaning|food|beach|plan)\/subscriptions\/[^/]+\/(cancel|resume|feedback)$/,
  // Provider withdrawals: pays from the BTC wallet when USD is short.
  /^\/account\/providers\/[^/]+\/payouts(\/available|\/request)?$/,
  // Owner hand-over links (Edge only — Nest never had them).
  /^\/admin\/providers\/[^/]+\/owner-invites$/,
  /^\/owner-invites\/[^/]+(\/claim)?$/,
  /^\/admin\/owner-invites$/,
  // What a business is told: new orders, ready-for-review, went live,
  // application decisions (Edge routes/provider-alerts.ts).
  /^\/mail\/new-order$/,
  // Bank transfer / Tigo Money: "I've sent it" alerts the admins (Edge routes/manual-payments.ts).
  /^\/payments\/manual\/notify$/,
  // Web push opt-in (Edge routes/push.ts).
  /^\/push\/(config|subscribe|unsubscribe|test)$/,
  /^\/account\/providers\/[^/]+\/review-request$/,
  /^\/admin\/providers\/[^/]+\/went-live$/,
  /^\/admin\/provider-applications\/[^/]+\/decision$/,
  // A business and its customers (Edge routes/provider-customers.ts).
  /^\/account\/providers\/[^/]+\/subscriptions\/[^/]+\/[^/]+\/cancel$/,
  /^\/account\/providers\/[^/]+\/(broadcast|clients)$/,
  // Who a person picker may show (admin: everyone; a business: its customers).
  /^\/account\/people(\/lookup)?$/,
  // Names for ids the caller may know, and the caller's own id (same file).
  /^\/account\/me\/uuid$/,
  // Phones and addresses: your own, or the people you may see (same file).
  /^\/account\/profiles?(\/lookup)?$/,
  // Collect at the till: the customer's list + Get, the business's day (Edge routes/redeem.ts).
  /^\/redeem\/[^/]+$/,
  /^\/till\/(lookup|redeem)$/,
  /^\/account\/providers\/[^/]+\/till-pin$/,
  /^\/account\/providers\/[^/]+\/redemptions(\/[^/]+\/void)?$/,
  /^\/account\/providers\/[^/]+\/reviews\/[^/]+\/reply$/,
  // "How it works" steps a business writes for its pages (Edge routes/how-it-works.ts).
  /^\/account\/providers\/[^/]+\/how-it-works$/,
  // Owner promo codes and team invites (Edge routes/provider-growth.ts).
  /^\/account\/providers\/[^/]+\/promo-codes(\/[^/]+)?$/,
  /^\/account\/providers\/[^/]+\/team-invites(\/[^/]+)?$/,
  // Car rentals: every write is server-side now (Edge routes/rentals.ts).
  // Favourites: list, save, unsave, and a guest's saves merged at sign-in.
  /^\/account\/favorites(\/(merge|(plan|provider|vehicle)\/[^/]+))?$/,
  /^\/rentals\/bookings(\/[^/]+\/(confirm|reference|cancel))?$/,
  // Fleet operations: bookings taken by hand, edits, handover/return, blocks.
  /^\/admin\/rentals\/(bookings|blocks)(\/[^/]+)?$/,
  /^\/account\/rental-fleet$/,
  // A business's own discounts and platform campaigns (Edge routes/discounts.ts).
  /^\/account\/providers\/[^/]+\/discounts(\/[^/]+|\/campaigns\/[^/]+\/join)?$/,
  /^\/admin\/discounts(\/[^/]+)?$/,
  /^\/admin\/discount-campaigns(\/[^/]+)?$/,
  // Paid placements (Edge routes/promotions.ts).
  /^\/promotions\/(active|events)$/,
  /^\/account\/providers\/[^/]+\/promotions(\/(boost|featured))?$/,
  /^\/admin\/promotions(\/settings|\/grant|\/[^/]+\/end)?$/,
  // Home collections, admin side (Edge routes/collections.ts).
  /^\/admin\/collections(\/[^/]+(\/plans)?)?$/,
  // QR showcases for hotel rooms (Edge routes/showcases.ts).
  /^\/showcases\/(claim|[^/]+(\/visit)?)$/,
  /^\/admin\/showcases(\/[^/]+(\/items)?)?$/,
  // Partners of the public API, admin side (Edge routes/partner-api.ts).
  /^\/admin\/api-partners(\/[^/]+(\/rotate-key)?)?$/,
  // Delivery zones, deliveries and couriers (Edge routes/delivery.ts).
  /^\/admin\/(delivery\/zones(\/[^/]+)?|deliveries(\/[^/]+)?|couriers(\/[^/]+)?)$/,
  /^\/courier\/deliveries(\/[^/]+)?$/,
  // A business's own zones (same file, owner/team side).
  /^\/account\/providers\/[^/]+\/delivery\/zones(\/[^/]+)?$/,
  // Reminder settings for every service (Edge routes/reminders.ts).
  /^\/account\/preferences\/(reminders|cleaning)$/,
  // The wallet: balance, top-ups, auto-renew from the balance (Edge routes/wallet.ts).
  /^\/account\/wallet(\/topups(\/confirm)?)?$/,
  /^\/account\/subscriptions\/[^/]+\/auto-renew$/,
  // The sales funnel per business (Edge routes/funnel.ts).
  /^\/funnel\/events$/,
  /^\/account\/providers\/[^/]+\/funnel$/,
  // The tag dictionary, admin side (Edge routes/tags.ts).
  /^\/admin\/tags(\/groups)?(\/[a-z0-9_]+)?$/,
  // Applications to sell (Edge routes/provider-applications.ts).
  /^\/provider-applications\/options$/,
  /^\/account\/provider-applications$/,
  /^\/admin\/provider-applications(\/[^/]+)?$/,
];

/** Full URL for an API path — the Edge Function if that path has moved, else the Nest API. */
export function apiUrlFor(path: string): string {
  const bare = path.split("?")[0];
  return EDGE_ROUTES.some((re) => re.test(bare)) ? `${EDGE_API_URL}${path}` : `${API_URL}${path}`;
}
