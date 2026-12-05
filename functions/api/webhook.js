import { jsonResponse, verifyStripeSignature } from "../_shared/stripe.js";

const SUPPORTED_EVENTS = new Set([
  "checkout.session.completed",
  "invoice.paid",
  "invoice.payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted"
]);
const MAX_WEBHOOK_BYTES = 1_048_576;

export async function onRequestPost({ request, env }) {
  if (!["test", "live"].includes(env.STRIPE_MODE) || !env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_")) {
    return jsonResponse({ error: "Webhook processing is not configured." }, 503);
  }
  if (!env.STRIPE_EVENTS) return jsonResponse({ error: "Webhook event storage is not configured." }, 503);

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_WEBHOOK_BYTES) return jsonResponse({ error: "The webhook payload is too large." }, 413);
  const payload = await request.text();
  if (new TextEncoder().encode(payload).byteLength > MAX_WEBHOOK_BYTES) {
    return jsonResponse({ error: "The webhook payload is too large." }, 413);
  }
  let validSignature = false;
  try {
    validSignature = await verifyStripeSignature(
      payload,
      request.headers.get("Stripe-Signature"),
      env.STRIPE_WEBHOOK_SECRET
    );
  } catch {
    return jsonResponse({ error: "The webhook signature could not be verified." }, 400);
  }
  if (!validSignature) return jsonResponse({ error: "Invalid webhook signature." }, 400);

  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    return jsonResponse({ error: "The webhook payload is not valid JSON." }, 400);
  }
  if (typeof event.id !== "string" || !event.id.startsWith("evt_") || typeof event.type !== "string") {
    return jsonResponse({ error: "The webhook event is incomplete." }, 400);
  }
  if (typeof event.livemode !== "boolean" || event.livemode !== (env.STRIPE_MODE === "live")) {
    return jsonResponse({ error: "The webhook event mode does not match the configured Stripe mode." }, 400);
  }
  if (!SUPPORTED_EVENTS.has(event.type)) return jsonResponse({ received: true, ignored: true });

  const key = `stripe-event:${event.id}`;
  try {
    if (await env.STRIPE_EVENTS.get(key)) return jsonResponse({ received: true, duplicate: true });
    await env.STRIPE_EVENTS.put(key, JSON.stringify({
      type: event.type,
      processedAt: new Date().toISOString()
    }), { expirationTtl: 60 * 60 * 24 * 365 });
    return jsonResponse({ received: true });
  } catch {
    console.error("Webhook event storage failed.");
    return jsonResponse({ error: "Webhook event storage is temporarily unavailable." }, 503);
  }
}
