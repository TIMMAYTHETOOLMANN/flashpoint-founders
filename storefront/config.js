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
    priceDisplay: "$5",
    priceUnit: "per application package",
    // Set to your live Stripe Payment Link (https://buy.stripe.com/...) before launch
    stripePaymentLink: "",
    // Set to your Cloudflare Pages Function (e.g. "/api/intake") or HTTPS intake endpoint
    intakeEndpoint: "",
    // Optional: vetted HTTPS external form URL (e.g. Google Form)
    externalIntakeUrl: "",
    // Set to your real support email address before launch
    supportEmail: ""
  };

  window.FLASHPOINT_CONFIG = {
    brandName: rawConfig.brandName,
    edition: rawConfig.edition,
    priceDisplay: rawConfig.priceDisplay,
    priceUnit: rawConfig.priceUnit,
    stripePaymentLink: safeHttpsUrl(rawConfig.stripePaymentLink),
    intakeEndpoint: safeRelativeOrHttps(rawConfig.intakeEndpoint),
    externalIntakeUrl: safeHttpsUrl(rawConfig.externalIntakeUrl),
    supportEmail: rawConfig.supportEmail.trim()
  };
})();
