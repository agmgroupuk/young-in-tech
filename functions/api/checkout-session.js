import { configError, jsonResponse, StripeApiError, stripeRequest } from "../_shared/stripe.js";

const MAX_BODY_BYTES = 8192;
const PRICE_ID_PATTERN = /^price_[A-Za-z0-9]+$/;

export async function onRequestPost({ request, env }) {
  const configurationError = configError(env);
  if (configurationError) return jsonResponse({ error: "Checkout is temporarily unavailable." }, 503);
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Send checkout details as JSON." }, 415);
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) return jsonResponse({ error: "The checkout request is too large." }, 413);

  let payload;
  try {
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES) {
      return jsonResponse({ error: "The checkout request is too large." }, 413);
    }
    payload = JSON.parse(body);
  } catch {
    return jsonResponse({ error: "The checkout request is not valid JSON." }, 400);
  }
  const priceId = payload?.priceId;
  const quantity = payload?.quantity ?? 1;
  if (typeof priceId !== "string" || !PRICE_ID_PATTERN.test(priceId)) {
    return jsonResponse({ error: "Choose a valid product price." }, 400);
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    return jsonResponse({ error: "Choose a quantity between 1 and 10." }, 400);
  }

  try {
    const price = await stripeRequest(env, `/prices/${encodeURIComponent(priceId)}?expand[]=product`);
    if (!price.active || !price.product || price.product.deleted || !price.product.active) {
      return jsonResponse({ error: "That product is no longer available." }, 404);
    }
    const mode = price.recurring ? "subscription" : "payment";
    const checkout = new URLSearchParams({
      mode,
      success_url: env.SUCCESS_URL ?? `${env.SITE_URL}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: env.CANCEL_URL ?? `${env.SITE_URL}/?checkout=cancelled`,
      "line_items[0][price]": price.id,
      "line_items[0][quantity]": String(quantity),
      locale: "auto",
      ui_mode: "hosted_page",
      billing_address_collection: "auto",
      "phone_number_collection[enabled]": "false",
      "automatic_tax[enabled]": "false",
      allow_promotion_codes: "false",
      submit_type: "auto",
      integration_identifier: "hosted_web_0001",
      origin_context: "web"
    });
    if (mode === "subscription") checkout.set("payment_method_collection", "always");
    const session = await stripeRequest(env, "/checkout/sessions", { method: "POST", body: checkout.toString() });
    const checkoutUrl = new URL(session.url);
    if (checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "checkout.stripe.com") {
      return jsonResponse({ error: "The payment service returned an invalid checkout link." }, 502);
    }
    return jsonResponse({ url: checkoutUrl.toString() }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    if (error instanceof StripeApiError && error.status === 404) {
      return jsonResponse({ error: "That product is no longer available." }, 404);
    }
    console.error(
      "Checkout session creation failed",
      error instanceof StripeApiError ? error.status : "unexpected error"
    );
    return jsonResponse({ error: "We couldn’t start checkout. Please try again." }, 502);
  }
}
