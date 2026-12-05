import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet as getProducts } from "../functions/api/products.js";
import { onRequestPost as createCheckout } from "../functions/api/checkout-session.js";
import { onRequestPost as receiveWebhook } from "../functions/api/webhook.js";
import { verifyStripeSignature } from "../functions/_shared/stripe.js";

const env = {
  SITE_URL: "https://ithai.ai",
  BRAND_NAME: "Young In Tech",
  STRIPE_MODE: "test",
  STRIPE_API_VERSION: "2026-11-18.endive",
  STRIPE_SECRET_KEY: "YOUR_STRIPE_SECRET_KEY_HERE",
  STRIPE_TEST_SECRET_KEY: "sk_test_example",
  STRIPE_SUCCESS_URL: "https://ithai.ai/success.html?session_id={CHECKOUT_SESSION_ID}",
  STRIPE_CANCEL_URL: "https://ithai.ai/?checkout=cancelled"
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

async function sign(payload, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`));
  const signature = [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${signature}`;
}

test("product catalogue returns active prices with subscription data", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /\/prices\?/);
    assert.equal(options.headers.get("Stripe-Version"), env.STRIPE_API_VERSION);
    assert.equal(options.headers.get("Authorization"), `Bearer ${env.STRIPE_TEST_SECRET_KEY}`);
    return jsonResponse({
      data: [
        {
          id: "price_monthly",
          currency: "usd",
          unit_amount: 1200,
          recurring: { interval: "month", interval_count: 1 },
          product: { id: "prod_monthly", name: "Studio Plus", active: true }
        },
        {
          id: "price_once",
          currency: "usd",
          unit_amount: 2900,
          recurring: null,
          product: { id: "prod_once", name: "Idea Kit", active: true }
        },
        {
          id: "price_hidden",
          currency: "usd",
          unit_amount: 900,
          recurring: null,
          product: { id: "prod_hidden", name: "Hidden", active: false }
        }
      ],
      has_more: false
    });
  };

  const response = await getProducts({ env });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.products.length, 2);
  assert.equal(result.products[0].prices[0].recurring.interval, "month");
  assert.equal(result.products[1].prices[0].recurring, null);
});

test("product catalogue uses a Live secret key when Live mode is enabled", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.get("Authorization"), "Bearer sk_live_example");
    return jsonResponse({ data: [], has_more: false });
  };
  const response = await getProducts({
    env: { ...env, STRIPE_MODE: "live", STRIPE_LIVE_SECRET_KEY: "sk_live_example" }
  });
  assert.equal(response.status, 200);
});

test("checkout derives its mode from the current Stripe price", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const modes = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).includes("/prices/")) {
      const isSubscription = String(url).includes("price_subtest");
      return jsonResponse({
        id: isSubscription ? "price_subtest" : "price_oncetest",
        active: true,
        recurring: isSubscription ? { interval: "week" } : null,
        product: { id: "prod_selected", active: true }
      });
    }
    const body = new URLSearchParams(options.body);
    modes.push(body.get("mode"));
    assert.equal(body.get("ui_mode"), "hosted_page");
    assert.equal(body.get("billing_address_collection"), "auto");
    assert.equal(body.get("phone_number_collection[enabled]"), "false");
    assert.equal(body.get("automatic_tax[enabled]"), "false");
    assert.equal(body.get("allow_promotion_codes"), "false");
    assert.equal(body.get("submit_type"), "auto");
    assert.equal(body.get("integration_identifier"), "hosted_web_0001");
    assert.equal(body.get("origin_context"), "web");
    assert.equal(body.get("success_url"), env.STRIPE_SUCCESS_URL);
    assert.equal(body.get("cancel_url"), env.STRIPE_CANCEL_URL);
    assert.equal(
      body.get("payment_method_collection"),
      body.get("mode") === "subscription" ? "always" : null
    );
    assert.ok(body.get("line_items[0][price]"));
    return jsonResponse({ url: "https://checkout.stripe.com/c/pay/cs_test_example" });
  };

  for (const [priceId, expectedMode] of [["price_subtest", "subscription"], ["price_oncetest", "payment"]]) {
    const response = await createCheckout({
      env,
      request: new Request("https://ithai.ai/api/checkout-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priceId })
      })
    });
    assert.equal(response.status, 200, priceId);
    assert.equal((await response.json()).url, "https://checkout.stripe.com/c/pay/cs_test_example");
    assert.equal(modes.at(-1), expectedMode);
  }
});

test("checkout rejects invalid input before contacting Stripe", async () => {
  const response = await createCheckout({
    env,
    request: new Request("https://ithai.ai/api/checkout-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priceId: "prod_not_a_price", quantity: 1 })
    })
  });
  assert.equal(response.status, 400);
});

test("webhook verifies signatures and records duplicate event IDs once", async () => {
  const secret = "whsec_example";
  const payload = JSON.stringify({ id: "evt_example", type: "invoice.paid", livemode: false });
  const values = new Map();
  const envWithStorage = {
    ...env,
    STRIPE_WEBHOOK_SECRET: secret,
    STRIPE_EVENTS: {
      async get(key) { return values.get(key) ?? null; },
      async put(key, value) { values.set(key, value); }
    }
  };
  const signature = await sign(payload, secret);
  assert.equal(await verifyStripeSignature(payload, signature, secret), true);

  const request = () => new Request("https://ithai.ai/api/webhook", {
    method: "POST",
    headers: { "Stripe-Signature": signature },
    body: payload
  });
  const first = await receiveWebhook({ request: request(), env: envWithStorage });
  const second = await receiveWebhook({ request: request(), env: envWithStorage });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { received: true });
  assert.deepEqual(await second.json(), { received: true, duplicate: true });
  assert.equal(values.size, 1);
});

test("webhook rejects invalid signatures and stale timestamps", async () => {
  const secret = "whsec_example";
  const payload = JSON.stringify({ id: "evt_example", type: "invoice.paid", livemode: false });
  const staleSignature = await sign(payload, secret, Math.floor(Date.now() / 1000) - 600);
  assert.equal(await verifyStripeSignature(payload, staleSignature, secret), false);

  const response = await receiveWebhook({
    request: new Request("https://ithai.ai/api/webhook", {
      method: "POST",
      headers: { "Stripe-Signature": "t=1,v1=invalid" },
      body: payload
    }),
    env: { ...env, STRIPE_WEBHOOK_SECRET: secret, STRIPE_EVENTS: { get: async () => null, put: async () => {} } }
  });
  assert.equal(response.status, 400);
});

test("webhook accepts Live events only when Live mode is configured", async () => {
  const secret = "whsec_example";
  const payload = JSON.stringify({ id: "evt_live_example", type: "invoice.paid", livemode: true });
  const signature = await sign(payload, secret);
  const envWithStorage = {
    ...env,
    STRIPE_MODE: "live",
    STRIPE_LIVE_SECRET_KEY: "sk_live_example",
    STRIPE_WEBHOOK_SECRET: secret,
    STRIPE_EVENTS: { get: async () => null, put: async () => {} }
  };
  const response = await receiveWebhook({
    request: new Request("https://ithai.ai/api/webhook", {
      method: "POST",
      headers: { "Stripe-Signature": signature },
      body: payload
    }),
    env: envWithStorage
  });
  assert.equal(response.status, 200);

  const testPayload = JSON.stringify({ id: "evt_test_example", type: "invoice.paid", livemode: false });
  const testSignature = await sign(testPayload, secret);
  const mismatchedMode = await receiveWebhook({
    request: new Request("https://ithai.ai/api/webhook", {
      method: "POST",
      headers: { "Stripe-Signature": testSignature },
      body: testPayload
    }),
    env: envWithStorage
  });
  assert.equal(mismatchedMode.status, 400);
});
