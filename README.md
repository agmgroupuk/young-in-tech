# Young In Tech

A static Cloudflare Pages site with Pages Functions for a dynamic Stripe product catalogue, hosted checkout, and signed webhooks.

## Local development

The site has no runtime package dependencies. Use Node.js 20 or newer to run its focused API tests:

```sh
npm test
```

Install Wrangler separately when you are ready to run or deploy Pages. Keep local secrets in an ignored `.dev.vars` file; never commit them.

## Cloudflare Pages setup

Create the Pages project `young-in-tech`, connect this GitHub repository, and configure the `main` branch for production deployments. The Pages build output is `public/`; Pages Functions live in `functions/`.

Create a new KV namespace and bind it to the Pages project as `STRIPE_EVENTS`. Configure these Pages environment variables for both production and preview as appropriate:

| Variable | Value |
| --- | --- |
| `SITE_URL` | `https://ithai.ai` |
| `BRAND_NAME` | `Young In Tech` |
| `STRIPE_MODE` | `test` |
| `STRIPE_API_VERSION` | `2026-11-18.endive` (current Stripe version verified against the API versioning documentation) |
| `STRIPE_SUCCESS_URL` | `https://ithai.ai/success.html?session_id={CHECKOUT_SESSION_ID}` |
| `STRIPE_CANCEL_URL` | `https://ithai.ai/?checkout=cancelled` |

Local Wrangler development loads the ignored root `.env` file. Replace its placeholders before testing; do not commit it. For production, set the same variable names in Cloudflare Pages: keep `STRIPE_SECRET_KEY`, `STRIPE_TEST_SECRET_KEY`, and `STRIPE_WEBHOOK_SECRET` as encrypted secrets, and set non-secret values as environment variables. `STRIPE_LIVE_SECRET_KEY` is not used; the application enforces test mode and rejects live keys.

Connect `ithai.ai` to the Pages project, configure the DNS records requested by Cloudflare, and wait for HTTPS provisioning before testing production checkout.

## Stripe

Use the connected test account’s existing active products and prices. The catalogue reads active Stripe prices and derives the checkout mode from each price’s `recurring` field; it does not create products or accept a payment mode from the browser.

Checkout sessions use the verified hosted-page settings from the connected Stripe Checkout configuration: hosted redirect, automatic billing-address collection, no phone or automatic-tax collection, promotions disabled, and web origin. Subscription sessions also always collect a payment method.

Configure a test-mode webhook endpoint at `https://ithai.ai/api/webhook` for:

- `checkout.session.completed`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Webhook signatures are checked against the exact raw request body and a five-minute timestamp tolerance. Processed event IDs are retained in KV for one year to suppress Stripe retries. The current handler records accepted event type and processing time; connect fulfillment or subscription-management work only when those business rules are defined.

## Endpoints

- `GET /api/products` — active products and prices, categorized by recurring or one-time price.
- `POST /api/checkout-session` — JSON `{ "priceId": "price_..." }`; optional integer `quantity` from 1 to 10. Checkout mode is selected from Stripe’s current price record.
- `POST /api/webhook` — Stripe-signed event receiver.

Policies are starter copy for this new project. Review them for the company’s legal jurisdiction, actual product delivery, and contact details before launch.
