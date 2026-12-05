// Cloudflare Pages Function for POST /api/intake
// Validates multipart/form-data submissions, exact consent version, file signatures,
// HTTPS-only webhook transport (no redirects), and basic per-isolate rate limiting.

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXT = [".pdf", ".doc", ".docx", ".txt"];
const ALLOWED_MIME_TYPES = new Set([
  "",
  "application/octet-stream",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain"
]);

const SUPPORTED_CONSENT_VERSION = "2026-12-05-v1";
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 5;
const ipHits = new Map();

const MAX_LENGTHS = {
  fullName: 120,
  email: 254,
  paymentRef: 120,
  jobUrl: 2048,
  notes: 2000,
  consentVersion: 40
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function jsonError(message, status) {
  return Response.json({ ok: false, error: message }, { status });
}

function checkRateLimit(request) {
  const ip =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "unknown";
  if (ip === "unknown") return true;

  const now = Date.now();
  const recent = (ipHits.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_REQUESTS) {
    ipHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  ipHits.set(ip, recent);
  return true;
}

async function hasValidSignature(file, lowerName) {
  const buf = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (buf.length === 0) return false;

  if (lowerName.endsWith(".pdf")) {
    // %PDF-
    return buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d;
  }
  if (lowerName.endsWith(".docx")) {
    // PK\x03\x04 (ZIP container)
    return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  }
  if (lowerName.endsWith(".doc")) {
    // OLE2 Compound Binary File
    const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    return buf.length >= 8 && ole.every((b, i) => buf[i] === b);
  }
  if (lowerName.endsWith(".txt")) {
    // Reject binary NUL bytes in plain-text uploads
    return !buf.includes(0x00);
  }
  return false;
}

export async function onRequestPost(context) {
  try {
    if (!checkRateLimit(context.request)) {
      return jsonError("Too many intake requests. Please wait before trying again.", 429);
    }

    const formData = await context.request.formData();

    // Basic spam mitigation: hidden honeypot field must remain empty
    const honeypot = String(formData.get("website") || "").trim();
    if (honeypot.length > 0) {
      return jsonError("Submission rejected.", 400);
    }

    const fullName = String(formData.get("fullName") || "").trim();
    const email = String(formData.get("email") || "").trim();
    const paymentRef = String(formData.get("paymentRef") || "").trim();
    const jobUrl = String(formData.get("jobUrl") || "").trim();
    const notes = String(formData.get("notes") || "").trim();
    const processingConsent = String(formData.get("processingConsent") || "").trim();
    const policyConsent = String(formData.get("policyConsent") || "").trim();
    const consentVersion = String(formData.get("consentVersion") || "").trim();
    const resumeFile = formData.get("resumeFile");

    if (!fullName || !email || !jobUrl || !(resumeFile instanceof File)) {
      return jsonError("Missing required fields.", 400);
    }

    if (
      fullName.length > MAX_LENGTHS.fullName ||
      email.length > MAX_LENGTHS.email ||
      paymentRef.length > MAX_LENGTHS.paymentRef ||
      jobUrl.length > MAX_LENGTHS.jobUrl ||
      notes.length > MAX_LENGTHS.notes ||
      consentVersion.length > MAX_LENGTHS.consentVersion
    ) {
      return jsonError("One or more fields exceed the maximum allowed length.", 400);
    }

    if (!EMAIL_RE.test(email)) {
      return jsonError("Invalid email address.", 400);
    }

    if (
      processingConsent !== "accepted" ||
      policyConsent !== "accepted" ||
      consentVersion !== SUPPORTED_CONSENT_VERSION
    ) {
      return jsonError("Valid processing consent, policy consent, and consent version are required.", 400);
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(jobUrl);
    } catch (_) {
      return jsonError("Invalid job URL.", 400);
    }
    if (parsedUrl.protocol !== "https:") {
      return jsonError("Job URL must use HTTPS.", 400);
    }

    const lowerName = resumeFile.name.toLowerCase();
    if (!ALLOWED_EXT.some((ext) => lowerName.endsWith(ext))) {
      return jsonError("Unsupported résumé file type.", 400);
    }

    const mimeType = String(resumeFile.type || "").toLowerCase().split(";")[0].trim();
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return jsonError("Unsupported résumé content type.", 400);
    }

    if (resumeFile.size <= 0) {
      return jsonError("Uploaded résumé file is empty.", 400);
    }

    if (resumeFile.size > MAX_FILE_BYTES) {
      return jsonError("File exceeds 5 MB limit.", 400);
    }

    if (!(await hasValidSignature(resumeFile, lowerName))) {
      return jsonError("File content does not match its declared résumé format.", 400);
    }

    const rawWebhookUrl = context.env && context.env.INTAKE_WEBHOOK_URL;
    if (!rawWebhookUrl) {
      return jsonError("Intake destination is not configured.", 503);
    }

    let parsedWebhook;
    try {
      parsedWebhook = new URL(String(rawWebhookUrl).trim());
    } catch (_) {
      return jsonError("Intake destination is misconfigured.", 503);
    }
    if (parsedWebhook.protocol !== "https:") {
      return jsonError("Intake destination must use HTTPS.", 503);
    }

    const submittedAt = new Date().toISOString();
    const forwardData = new FormData();
    forwardData.set("fullName", fullName);
    forwardData.set("email", email);
    forwardData.set("paymentRef", paymentRef);
    forwardData.set("jobUrl", parsedUrl.href);
    forwardData.set("notes", notes);
    forwardData.set("processingConsent", processingConsent);
    forwardData.set("policyConsent", policyConsent);
    forwardData.set("consentVersion", consentVersion);
    forwardData.set("submittedAt", submittedAt);
    forwardData.set("resumeFile", resumeFile, resumeFile.name);

    let upstream;
    try {
      upstream = await fetch(parsedWebhook.href, {
        method: "POST",
        body: forwardData,
        redirect: "manual"
      });
    } catch (_) {
      return jsonError("Unable to reach intake destination.", 502);
    }

    if (upstream.status >= 300 && upstream.status < 400) {
      return jsonError("Upstream intake redirect rejected.", 502);
    }

    if (!upstream.ok) {
      return jsonError("Upstream intake delivery failed.", 502);
    }

    return Response.json({ ok: true, submittedAt });
  } catch (_) {
    return jsonError("Invalid form submission.", 400);
  }
}
