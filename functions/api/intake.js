// Cloudflare Pages Function for POST /api/intake
// Validates multipart/form-data submissions, consent, and file constraints without exposing secrets.
// Configure INTAKE_WEBHOOK_URL in Cloudflare Pages environment variables to forward submissions.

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

export async function onRequestPost(context) {
  try {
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
    const consentVersion = String(formData.get("consentVersion") || "2026-12-05-v1").trim();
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

    if (processingConsent !== "accepted" || policyConsent !== "accepted") {
      return jsonError("Both processing and policy consents must be accepted.", 400);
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

    const webhookUrl = context.env && context.env.INTAKE_WEBHOOK_URL;
    if (!webhookUrl) {
      return jsonError("Intake destination is not configured.", 503);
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
      upstream = await fetch(webhookUrl, { method: "POST", body: forwardData });
    } catch (_) {
      return jsonError("Unable to reach intake destination.", 502);
    }

    if (!upstream.ok) {
      return jsonError("Upstream intake delivery failed.", 502);
    }

    return Response.json({ ok: true, submittedAt });
  } catch (_) {
    return jsonError("Invalid form submission.", 400);
  }
}
