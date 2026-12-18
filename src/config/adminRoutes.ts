/**
 * Admin route constants used by the sidebar nav config (adminNav.ts).
 *
 * Only nav-referenced routes live here — per-service admin pages (BeachClub,
 * Food, CarRentals, Cleaning legacy) are accessed via URL only or embedded
 * inside provider workspaces, so their paths don't need central constants.
 */
export const adminRoutes = {
  superAdminDashboard: "/admin/dashboard",
  superAdminAnalytics: "/admin/analytics",
  superAdminPayments: "/admin/payments",
  /** Payment methods on/off and their fees — a setting, not a report. */
  superAdminPaymentSettings: "/admin/settings/payments",
  superAdminServices: "/admin/services",
  /** Drill-down entry point — service cards, each opening its own detail page. */
  superAdminMarketplace: "/admin/marketplace",
  superAdminMarketplaceProviders: "/admin/marketplace/providers",
  superAdminMarketplacePlans: "/admin/marketplace/plans",
  superAdminMarketplaceReviews: "/admin/marketplace/reviews",
  superAdminAnnouncements: "/admin/announcements",
  superAdminPromoCodes: "/admin/promo-codes",
  superAdminPromotions: "/admin/promotions",
  superAdminDiscounts: "/admin/discounts",
  superAdminCollections: "/admin/collections",
  /** Our own QR codes for hotel rooms: picked offers at a lower commission. */
  superAdminQrShowcases: "/admin/qr-showcases",
  /** Sites and apps that sell through the partner API: keys, commission. */
  superAdminApiPartners: "/admin/api-partners",
  superAdminDelivery: "/admin/delivery",
  superAdminMarketplaceSubscriptions: "/admin/marketplace/subscriptions",
  superAdminTransport: "/admin/transport",
  /** The old address; still resolves so bookmarks survive. */
  superAdminCarRentals: "/admin/car-rentals",
  superAdminUsers: "/admin/users",
  superAdminSupport: "/admin/support",
  superAdminLocations: "/admin/locations",
  superAdminTags: "/admin/tags",
  superAdminAds: "/admin/ads",
  superAdminPartners: "/admin/partners",
  superAdminRoles: "/admin/roles",
  superAdminAuditLogs: "/admin/audit-logs",
  // Its own item under Work; the URL stays under Businesses so old links hold.
  superAdminProviderApplications: "/admin/marketplace/providers/applications",
} as const;

export const publicRoutes = {
  userSite: "/discovery",
} as const;
