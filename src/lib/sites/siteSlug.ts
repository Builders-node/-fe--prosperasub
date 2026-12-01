import { tr } from "@/lib/tr";

/**
 * Mini-site addresses: everysub.net/<slug>. The slug lives at the top level of
 * the site, so it must never shadow an app route. Anything the router or the
 * marketing pages use is reserved here (and the router only tries a slug when
 * no other route matched).
 */
const RESERVED = new Set([
  "admin", "api", "app", "account", "auth", "login", "logout", "signup", "register", "discovery", "discover",
  "plans", "plan", "checkout", "cart", "services", "service", "providers", "provider", "my-provider", "my-subscriptions",
  "subscriptions", "vehicles", "food", "cleaning", "beach", "beach-club", "es", "en", "help", "support", "about",
  "terms", "privacy", "blog", "guides", "guide", "pricing", "business", "businesses", "partners", "owner-invites",
  "invite", "redeem", "till", "verify", "profile", "settings", "notifications", "favorites", "collections",
  "sitemap", "robots", "assets", "static", "public", "everysub", "prospera", "roatan", "www", "mail", "s",
  // Every top-level path in App.tsx, so a slug can never shadow one.
  "become-a-provider", "become-provider", "cars", "claim-business", "courier", "dashboard", "dev", "feedback",
  "for-business", "history", "how-it-works", "my-business", "my-cleaning", "my-restaurant", "oauth",
  "pay-with-bitcoin", "reset-password", "search",
]);

export function isReservedSiteSlug(slug: string): boolean {
  return RESERVED.has(slug.toLowerCase());
}

export function siteSlugError(slug: string): string | null {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) return tr("3–40 letters, numbers or dashes; not starting or ending with a dash.");
  if (isReservedSiteSlug(slug)) return tr("That address is taken by the site itself.");
  return null;
}
