const subscriptionGrid = document.querySelector("#subscription-grid");
const oneTimeGrid = document.querySelector("#one-time-grid");
const catalogStatus = document.querySelector("#catalog-status");
const toast = document.querySelector("#checkout-toast");
const tabs = [...document.querySelectorAll(".product-tab")];
const panels = [...document.querySelectorAll(".product-panel")];

document.querySelector("#current-year").textContent = String(new Date().getFullYear());

const menuToggle = document.querySelector(".menu-toggle");
const navigation = document.querySelector("#primary-nav");
menuToggle.addEventListener("click", () => {
  const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
  menuToggle.setAttribute("aria-expanded", String(!isOpen));
  navigation.classList.toggle("is-open", !isOpen);
});
navigation.addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    menuToggle.setAttribute("aria-expanded", "false");
    navigation.classList.remove("is-open");
  }
});

for (const tab of tabs) {
  tab.addEventListener("click", () => {
    for (const item of tabs) {
      const selected = item === tab;
      item.classList.toggle("is-active", selected);
      item.setAttribute("aria-selected", String(selected));
      item.tabIndex = selected ? 0 : -1;
    }
    for (const panel of panels) {
      const selected = panel.id === tab.getAttribute("aria-controls");
      panel.hidden = !selected;
      panel.classList.toggle("is-active", selected);
    }
  });
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(tabs.indexOf(tab) + direction + tabs.length) % tabs.length];
    next.focus();
    next.click();
  });
}

if (new URLSearchParams(window.location.search).get("checkout") === "cancelled") {
  showToast("No charge was made. Your checkout was cancelled; you can choose another option whenever you’re ready.");
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  window.setTimeout(() => { toast.hidden = true; }, 6500);
}

function formatPrice(price) {
  if (price.unitAmount === null || price.unitAmount === undefined) return null;
  const currency = price.currency.toUpperCase();
  const formatter = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency
  });
  const minorUnitDigits = formatter.resolvedOptions().maximumFractionDigits;
  return formatter.format(price.unitAmount / (10 ** minorUnitDigits));
}

function intervalText(price) {
  if (!price.recurring) return "one-time";
  const interval = price.recurring.interval;
  const count = price.recurring.intervalCount;
  const unit = { day: "day", week: "week", month: "month", year: "year" }[interval] ?? interval;
  return count === 1 ? `per ${unit}` : `every ${count} ${unit}s`;
}

function renderProduct(product, kind) {
  const card = document.createElement("article");
  card.className = "product-card";
  const top = document.createElement("div");
  top.className = "product-card-top";
  const label = document.createElement("span");
  label.className = "product-label";
  label.textContent = kind === "subscription" ? "Made to keep going" : "A little something extra";
  const icon = document.createElement("span");
  icon.className = "product-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = kind === "subscription" ? "↻" : "✳";
  top.append(label, icon);
  const name = document.createElement("h3");
  name.textContent = product.name;
  const description = document.createElement("p");
  description.className = "product-description";
  description.textContent = product.description || "A thoughtful tool from Young In Tech.";
  card.append(top, name, description);
  for (const price of product.prices) {
    const amount = formatPrice(price);
    const row = document.createElement("div");
    row.className = "price-row";
    const value = document.createElement("span");
    value.className = "price-amount";
    value.textContent = amount ?? "Flexible";
    const interval = document.createElement("span");
    interval.className = "price-interval";
    interval.textContent = intervalText(price);
    row.append(value, interval);
    const button = document.createElement("button");
    button.className = "product-button";
    button.type = "button";
    button.dataset.priceId = price.id;
    button.innerHTML = `<span>${kind === "subscription" ? "Subscribe now" : "Buy now"}</span><span class="button-arrow" aria-hidden="true">↗</span>`;
    button.addEventListener("click", () => startCheckout(button, price.id));
    card.append(row, button);
  }
  return card;
}

function renderCatalog(products) {
  const subscriptions = products.filter((product) => product.prices.some((price) => price.recurring));
  const oneTime = products.filter((product) => product.prices.some((price) => !price.recurring));
  const subscriptionProducts = subscriptions.flatMap((product) =>
    product.prices.filter((price) => price.recurring).map((price) => ({ ...product, prices: [price] }))
  );
  const oneTimeProducts = oneTime.flatMap((product) =>
    product.prices.filter((price) => !price.recurring).map((price) => ({ ...product, prices: [price] }))
  );
  subscriptionGrid.replaceChildren(...subscriptionProducts.map((product) => renderProduct(product, "subscription")));
  oneTimeGrid.replaceChildren(...oneTimeProducts.map((product) => renderProduct(product, "one-time")));
  document.querySelector('[data-count="subscriptions"]').textContent = String(subscriptionProducts.length);
  document.querySelector('[data-count="one-time"]').textContent = String(oneTimeProducts.length);
  catalogStatus.textContent = products.length ? "Prices shown in your local currency where available." : "Our shop is getting ready. Check back soon or get in touch.";
  if (!subscriptionProducts.length) addEmptyState(subscriptionGrid, "No subscriptions just yet.", "New plans are on the way. In the meantime, have a look at our one-time offerings.");
  if (!oneTimeProducts.length) addEmptyState(oneTimeGrid, "No one-time products just yet.", "We’re working on something good. Check back soon.");
}

function addEmptyState(grid, title, description) {
  const empty = document.createElement("div");
  empty.className = "empty-state";
  const heading = document.createElement("strong");
  heading.textContent = title;
  const body = document.createElement("p");
  body.textContent = description;
  empty.append(heading, body);
  grid.append(empty);
}

async function startCheckout(button, priceId) {
  button.disabled = true;
  const label = button.querySelector("span");
  const originalLabel = label.textContent;
  label.textContent = "Opening secure checkout…";
  try {
    const response = await fetch("/api/checkout-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priceId })
    });
    const data = await response.json();
    if (!response.ok || typeof data.url !== "string") {
      throw new Error(data.error || "We couldn’t start checkout. Please try again.");
    }
    window.location.assign(data.url);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "We couldn’t start checkout. Please try again.");
    button.disabled = false;
    label.textContent = originalLabel;
  }
}

async function loadCatalog() {
  try {
    const response = await fetch("/api/products", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("The shop is temporarily unavailable.");
    const data = await response.json();
    if (!Array.isArray(data.products)) throw new Error("The shop returned an unexpected response.");
    renderCatalog(data.products);
  } catch {
    subscriptionGrid.replaceChildren();
    oneTimeGrid.replaceChildren();
    catalogStatus.textContent = "We couldn’t load the shop right now. Please try again in a moment.";
    addEmptyState(subscriptionGrid, "The shop is taking a breather.", "Please refresh in a moment, or reach out and we’ll be happy to help.");
  }
}

loadCatalog();
