import { accountApi } from "@/integrations/supabase/client";

/**
 * Tell the admin a customer says they've sent a bank transfer or Tigo Money
 * payment, so somebody checks the account and confirms it in the Dashboard.
 * Fire-and-forget: the order is already saved as pending and visible in the
 * "Awaiting payment" queue whether or not this message gets through.
 */
export async function notifyManualPayment(
  table: "provider_subscriptions" | "food_subscriptions" | "cleaning_subscriptions" | "rental_bookings",
  orderId: string | null | undefined,
  reference?: string,
): Promise<void> {
  if (!orderId) return;
  try {
    await accountApi("/payments/manual/notify", {
      method: "POST",
      body: JSON.stringify({ table, orderId: String(orderId), reference: reference || undefined }),
    });
  } catch {
    // The queue is the source of truth; see above.
  }
}
