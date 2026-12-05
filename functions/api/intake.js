// Cloudflare Pages Function for POST /api/intake
// Validates multipart/form-data submissions without exposing secrets in frontend JS.
// Configure INTAKE_WEBHOOK_URL in Cloudflare Pages environment variables to forward submissions.

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXT = [".pdf", ".doc", ".docx", ".txt"];

export async function onRequestPost(context) {
  try {
    const formData = await context.request.formData();
    const fullName = String(formData.get("fullName") || "").trim();
    const email = String(formData.get("email") || "").trim();
    const paymentRef = String(formData.get("paymentRef") || "").trim();
    const jobUrl = String(formData.get("jobUrl") || "").trim();
    const notes = String(formData.get("notes") || "").trim();
    const resumeFile = formData.get("resumeFile");

    if (!fullName || !email || !jobUrl || !(resumeFile instanceof File)) {
      return Response.json({ ok: false, error: "Missing required fields." }, { status: 400 });
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(jobUrl);
    } catch (_) {
      return Response.json({ ok: false, error: "Invalid job URL." }, { status: 400 });
    }
    if (parsedUrl.protocol !== "https:") {
      return Response.json({ ok: false, error: "Job URL must use HTTPS." }, { status: 400 });
    }

    const lowerName = resumeFile.name.toLowerCase();
    if (!ALLOWED_EXT.some((ext) => lowerName.endsWith(ext))) {
      return Response.json({ ok: false, error: "Unsupported résumé file type." }, { status: 400 });
    }
    if (resumeFile.size > MAX_FILE_BYTES) {
      return Response.json({ ok: false, error: "File exceeds 5 MB limit." }, { status: 400 });
    }

    const webhookUrl = context.env && context.env.INTAKE_WEBHOOK_URL;
    if (!webhookUrl) {
      return Response.json(
        { ok: false, error: "INTAKE_WEBHOOK_URL is not configured on the server." },
        { status: 503 }
      );
    }

    const forwardData = new FormData();
    forwardData.set("fullName", fullName);
    forwardData.set("email", email);
    forwardData.set("paymentRef", paymentRef);
    forwardData.set("jobUrl", parsedUrl.href);
    forwardData.set("notes", notes);
    forwardData.set("resumeFile", resumeFile, resumeFile.name);

    const upstream = await fetch(webhookUrl, { method: "POST", body: forwardData });
    if (!upstream.ok) {
      return Response.json({ ok: false, error: "Upstream intake delivery failed." }, { status: 502 });
    }

    return Response.json({ ok: true });
  } catch (_) {
    return Response.json({ ok: false, error: "Invalid form submission." }, { status: 400 });
  }
}
