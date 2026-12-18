// FLASHPOINT Founder's Edition — Storefront Configuration
// All external URLs must use HTTPS. No secrets or API keys belong in frontend JS.
(function () {
  function safeHttpsUrl(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    if (!trimmed) return "";
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:" ? parsed.href : "";
    } catch (_) {
      return "";
    }
  }

  function safeRelativeOrHttps(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("/")) return trimmed;
    return safeHttpsUrl(trimmed);
  }

  const rawConfig = {
    brandName: "FLASHPOINT",
    edition: "Founder's Edition",
    trialDays: 3,
    priceDisplay: "$6.67",
    priceUnit: "per month after 3-day free trial",
    // Set to your live Stripe Payment Link (https://buy.stripe.com/...) for post-trial continuation
    stripePaymentLink: "https://buy.stripe.com/4gM5kDgoLbkqfEj64b5J600",
    // Native Cloudflare Pages Function endpoint
    intakeEndpoint: "/api/intake",
    // Public Cloudflare Turnstile Site Key (never put TURNSTILE_SECRET_KEY here)
    turnstileSiteKey: "0x4AAAAAAGieKU6AAlLwJGT5",
    // Set to your real monitored support email address before launch
    supportEmail: ""
  };

  window.FLASHPOINT_CONFIG = {
    brandName: rawConfig.brandName,
    edition: rawConfig.edition,
    trialDays: rawConfig.trialDays,
    priceDisplay: rawConfig.priceDisplay,
    priceUnit: rawConfig.priceUnit,
    stripePaymentLink: safeHttpsUrl(rawConfig.stripePaymentLink),
    intakeEndpoint: safeRelativeOrHttps(rawConfig.intakeEndpoint),
    turnstileSiteKey: rawConfig.turnstileSiteKey.trim(),
    supportEmail: rawConfig.supportEmail.trim()
  };
})();
