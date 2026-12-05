const STRIPE_API = "https://api.stripe.com/v1";

function getSecretKey(env) {
  const isLive = env.STRIPE_MODE === "live";
  const prefix = isLive ? "sk_live_" : "sk_test_";
  const candidates = isLive
    ? [env.STRIPE_LIVE_SECRET_KEY, env.STRIPE_SECRET_KEY]
    : [env.STRIPE_TEST_SECRET_KEY, env.STRIPE_SECRET_KEY];
  return candidates.find((value) => typeof value === "string" && value.startsWith(prefix));
}

export class StripeApiError extends Error {
  constructor(status) {
    super("The payment service could not complete the request.");
    this.name = "StripeApiError";
    this.status = status;
  }
}

export function configError(env) {
  if (env.STRIPE_MODE !== "test" && env.STRIPE_MODE !== "live") {
    return "Stripe mode is not configured correctly.";
  }
  if (!getSecretKey(env)) {
    return `A Stripe ${env.STRIPE_MODE} secret key is not configured.`;
  }
  if (!env.STRIPE_API_VERSION) return "The Stripe API version is not configured.";
  if (!env.SITE_URL || !env.BRAND_NAME) return "The site configuration is incomplete.";
  if (!env.STRIPE_SUCCESS_URL || !env.STRIPE_CANCEL_URL) return "The Checkout URLs are not configured.";
  return null;
}

export function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });
}

export async function stripeRequest(env, path, options = {}) {
  const error = configError(env);
  if (error) throw new Error(error);
  const headers = new Headers({
    Authorization: `Bearer ${getSecretKey(env)}`,
    "Stripe-Version": env.STRIPE_API_VERSION
  });
  if (options.body) headers.set("Content-Type", "application/x-www-form-urlencoded");
  const response = await fetch(`${STRIPE_API}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body
  });
  if (!response.ok) {
    console.error("Stripe API request failed with status", response.status);
    throw new StripeApiError(response.status);
  }
  return response.json();
}

export function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function verifyStripeSignature(payload, signatureHeader, secret, now = Date.now()) {
  if (!signatureHeader || !secret) return false;
  let timestamp;
  const signatures = [];
  for (const part of signatureHeader.split(",")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator);
    const value = part.slice(separator + 1);
    if (key === "t" && /^\d+$/.test(value)) timestamp = Number(value);
    if (key === "v1" && /^[a-f\d]{64}$/i.test(value)) signatures.push(value);
  }
  if (!timestamp || signatures.length === 0 || Math.abs(Math.floor(now / 1000) - timestamp) > 300) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`));
  const expected = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return signatures.some((signature) => constantTimeEqual(signature.toLowerCase(), expected));
}
