import { configError, jsonResponse, StripeApiError, stripeRequest } from "../_shared/stripe.js";

export async function onRequestGet({ env }) {
  const configurationError = configError(env);
  if (configurationError) return jsonResponse({ error: "The product catalogue is temporarily unavailable." }, 503);

  try {
    const productsById = new Map();
    let startingAfter;
    do {
      const params = new URLSearchParams({ active: "true", limit: "100" });
      params.append("expand[]", "data.product");
      if (startingAfter) params.set("starting_after", startingAfter);
      const page = await stripeRequest(env, `/prices?${params}`);
      for (const price of page.data) {
        const product = price.product;
        if (!product || typeof product !== "object" || product.deleted || !product.active) continue;
        if (!productsById.has(product.id)) {
          productsById.set(product.id, {
            id: product.id,
            name: product.name,
            description: product.description ?? "",
            prices: []
          });
        }
        productsById.get(product.id).prices.push({
          id: price.id,
          currency: price.currency,
          unitAmount: price.unit_amount,
          recurring: price.recurring
            ? { interval: price.recurring.interval, intervalCount: price.recurring.interval_count }
            : null
        });
      }
      startingAfter = page.has_more ? page.data.at(-1)?.id : undefined;
      if (page.has_more && !startingAfter) throw new Error("Stripe returned an incomplete price page.");
    } while (startingAfter);

    const products = [...productsById.values()].filter((product) => product.prices.length > 0);
    return jsonResponse({ products }, 200, { "Cache-Control": "public, max-age=120, stale-while-revalidate=300" });
  } catch (error) {
    console.error(
      "Product catalogue request failed",
      error instanceof StripeApiError ? error.status : "unexpected error"
    );
    return jsonResponse({ error: "The product catalogue is temporarily unavailable." }, 502);
  }
}
