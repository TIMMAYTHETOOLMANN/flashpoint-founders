// Cloudflare Pages Function for POST /api/intake
// Native storage: Turnstile verification -> private R2 upload -> D1 trial/order record.
// Note: File signature checks are format screening only, not antivirus/malware scanning.

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = 6 * 1024 * 1024;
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
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const MAX_LENGTHS = {
  fullName: 120,
  email: 254,
  targetRoles: 240,
  targetCompensation: 120,
  locationPreference: 120,
  jobUrl: 2048,
  notes: 2000,
  consentVersion: 40,
  turnstileToken: 2048
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function jsonError(message, status) {
  return Response.json({ ok: false, error: message }, { status });
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function signOrderSession(orderId, submittedAt, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${orderId}:${submittedAt}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

function getExtension(lowerName) {
  for (const ext of ALLOWED_EXT) {
    if (lowerName.endsWith(ext)) return ext;
  }
  return "";
}

async function detectSignature(file, ext) {
  const buf = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (buf.length === 0) return "";

  if (ext === ".pdf") {
    const isPdf = buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d;
    return isPdf ? "pdf_header" : "";
  }
  if (ext === ".docx") {
    const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    return isZip ? "docx_zip_header" : "";
  }
  if (ext === ".doc") {
    const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    const isOle = buf.length >= 8 && ole.every((b, i) => buf[i] === b);
    return isOle ? "doc_ole2_header" : "";
  }
  if (ext === ".txt") {
    return !buf.includes(0x00) ? "txt_no_nul" : "";
  }
  return "";
}

async function verifyTurnstile(token, secretKey, remoteIp) {
  const body = new URLSearchParams();
  body.set("secret", secretKey);
  body.set("response", token);
  if (remoteIp) body.set("remoteip", remoteIp);

  let res;
  try {
    res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString()
    });
  } catch (_) {
    return { ok: false, status: 502, error: "Unable to verify anti-bot challenge." };
  }

  if (!res.ok) {
    return { ok: false, status: 502, error: "Anti-bot verification service unavailable." };
  }

  let data;
  try {
    data = await res.json();
  } catch (_) {
    return { ok: false, status: 502, error: "Invalid anti-bot verification response." };
  }

  if (!data || data.success !== true) {
    return { ok: false, status: 403, error: "Anti-bot verification failed or expired. Please retry." };
  }
  return { ok: true };
}

export async function onRequestPost(context) {
  try {
    const contentType = String(context.request.headers.get("Content-Type") || "").toLowerCase();
    if (!contentType.includes("multipart/form-data")) {
      return jsonError("Content-Type must be multipart/form-data.", 415);
    }

    const contentLengthHeader = context.request.headers.get("Content-Length");
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_REQUEST_BYTES) {
      return jsonError("Request payload exceeds maximum allowed size.", 413);
    }

    const formData = await context.request.formData();

    // Basic spam mitigation: hidden honeypot field must remain empty
    const honeypot = String(formData.get("website") || "").trim();
    if (honeypot.length > 0) {
      return jsonError("Submission rejected.", 400);
    }

    const fullName = String(formData.get("fullName") || "").trim();
    const email = String(formData.get("email") || "").trim();
    const targetRoles = String(formData.get("targetRoles") || "").trim();
    const targetCompensation = String(formData.get("targetCompensation") || "").trim();
    const locationPreference = String(formData.get("locationPreference") || "").trim();
    const jobUrl = String(formData.get("jobUrl") || "").trim();
    const notes = String(formData.get("notes") || "").trim();
    const processingConsent = String(formData.get("processingConsent") || "").trim();
    const policyConsent = String(formData.get("policyConsent") || "").trim();
    const consentVersion = String(formData.get("consentVersion") || "").trim();
    const turnstileToken = String(
      formData.get("cf-turnstile-response") || formData.get("turnstileToken") || ""
    ).trim();
    const resumeFile = formData.get("resumeFile");

    if (!fullName || !email || !targetRoles || !targetCompensation || !locationPreference || !(resumeFile instanceof File)) {
      return jsonError("Missing required fields.", 400);
    }

    if (
      fullName.length > MAX_LENGTHS.fullName ||
      email.length > MAX_LENGTHS.email ||
      targetRoles.length > MAX_LENGTHS.targetRoles ||
      targetCompensation.length > MAX_LENGTHS.targetCompensation ||
      locationPreference.length > MAX_LENGTHS.locationPreference ||
      jobUrl.length > MAX_LENGTHS.jobUrl ||
      notes.length > MAX_LENGTHS.notes ||
      consentVersion.length > MAX_LENGTHS.consentVersion ||
      turnstileToken.length > MAX_LENGTHS.turnstileToken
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

    if (!turnstileToken) {
      return jsonError("Missing Turnstile verification token.", 400);
    }

    let normalizedJobUrl = null;
    if (jobUrl) {
      let parsedUrl;
      try {
        parsedUrl = new URL(jobUrl);
      } catch (_) {
        return jsonError("Invalid sample job URL.", 400);
      }
      if (parsedUrl.protocol !== "https:") {
        return jsonError("Sample job URL must use HTTPS.", 400);
      }
      normalizedJobUrl = parsedUrl.href;
    }

    const lowerName = resumeFile.name.toLowerCase();
    const fileExt = getExtension(lowerName);
    if (!fileExt) {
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

    const signatureType = await detectSignature(resumeFile, fileExt);
    if (!signatureType) {
      return jsonError("File content does not match its declared résumé format.", 400);
    }

    const env = context.env || {};
    if (!env.TURNSTILE_SECRET_KEY || !env.DB || !env.PRIVATE_UPLOADS) {
      return jsonError("Intake service bindings are not configured.", 503);
    }

    const remoteIp = context.request.headers.get("CF-Connecting-IP") || "";
    const turnstileCheck = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET_KEY, remoteIp);
    if (!turnstileCheck.ok) {
      return jsonError(turnstileCheck.error, turnstileCheck.status);
    }

    const orderId = "fp_" + randomHex(12);
    const r2ObjectKey = "intake/" + crypto.randomUUID() + fileExt;
    const nowIso = new Date().toISOString();
    const fileBytes = await resumeFile.arrayBuffer();

    try {
      await env.PRIVATE_UPLOADS.put(r2ObjectKey, fileBytes, {
        httpMetadata: {
          contentType: mimeType || "application/octet-stream"
        },
        customMetadata: {
          orderId,
          scanStatus: "unverified_quarantined"
        }
      });
    } catch (_) {
      return jsonError("Unable to store uploaded résumé.", 502);
    }

    try {
      await env.DB.prepare(
        `INSERT INTO orders (
          order_id, created_at, submitted_at,
          full_name, email, target_roles, target_compensation, location_preference,
          job_url, notes,
          payment_status, fulfillment_status,
          processing_consent, policy_consent, consent_version,
          original_filename, file_extension, verified_signature_type,
          file_scan_status, r2_object_key, file_size
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'trial_no_card', 'trial_requested', ?, ?, ?, ?, ?, ?, 'unverified_quarantined', ?, ?)`
      )
        .bind(
          orderId,
          nowIso,
          nowIso,
          fullName,
          email,
          targetRoles,
          targetCompensation,
          locationPreference,
          normalizedJobUrl,
          notes || null,
          processingConsent,
          policyConsent,
          consentVersion,
          resumeFile.name.slice(0, 255),
          fileExt,
          signatureType,
          r2ObjectKey,
          resumeFile.size
        )
        .run();
    } catch (_) {
      // Clean up orphaned R2 object if D1 insert fails
      try {
        await env.PRIVATE_UPLOADS.delete(r2ObjectKey);
      } catch (_) {}
      return jsonError("Unable to record trial intake.", 500);
    }

    const sessionToken = await signOrderSession(
      orderId,
      nowIso,
      env.AGENT_SESSION_SECRET || env.TURNSTILE_SECRET_KEY
    );

    return Response.json({
      ok: true,
      orderId,
      sessionToken,
      paymentStatus: "trial_no_card",
      fulfillmentStatus: "trial_requested",
      submittedAt: nowIso
    });
  } catch (_) {
    return jsonError("Invalid form submission.", 400);
  }
}
