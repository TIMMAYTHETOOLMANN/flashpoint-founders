import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../functions/api/intake.js";

function buildValidFormData(overrides = {}) {
  const fd = new FormData();
  const fields = {
    fullName: "Jordan Vance",
    email: "jordan@example.org",
    paymentRef: "cs_test_123",
    jobUrl: "https://boards.greenhouse.io/acme/jobs/42",
    notes: "Ready for review",
    processingConsent: "accepted",
    policyConsent: "accepted",
    consentVersion: "2026-12-05-v1",
    website: "",
    ...overrides
  };

  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== null) fd.set(k, v);
  }

  if (!("resumeFile" in overrides)) {
    const file = new File(["%PDF-1.4\nSample resume content"], "resume.pdf", { type: "application/pdf" });
    fd.set("resumeFile", file);
  } else if (overrides.resumeFile) {
    fd.set("resumeFile", overrides.resumeFile);
  }
  return fd;
}

async function callHandler(formData, env = {}, headers = {}) {
  const request = new Request("https://example.pages.dev/api/intake", {
    method: "POST",
    headers,
    body: formData
  });
  return onRequestPost({ request, env });
}

test("intake.js: valid HTTPS forwarding succeeds with redirect:manual and intact PDF bytes", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedRedirect = "";
  let capturedFormData = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedRedirect = init.redirect;
    capturedFormData = init.body;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  try {
    const res = await callHandler(buildValidFormData(), {
      INTAKE_WEBHOOK_URL: "https://hooks.example.org/intake"
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.ok(json.submittedAt);
    assert.equal(capturedUrl, "https://hooks.example.org/intake");
    assert.equal(capturedRedirect, "manual");
    assert.equal(capturedFormData.get("processingConsent"), "accepted");
    assert.equal(capturedFormData.get("policyConsent"), "accepted");
    assert.equal(capturedFormData.get("consentVersion"), "2026-12-05-v1");
    const forwardedFile = capturedFormData.get("resumeFile");
    assert.equal(await forwardedFile.text(), "%PDF-1.4\nSample resume content");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("intake.js: rejects missing/false consent and missing/mismatched consentVersion", async () => {
  const env = { INTAKE_WEBHOOK_URL: "https://hooks.example.org/intake" };
  assert.equal((await callHandler(buildValidFormData({ processingConsent: "" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ policyConsent: "false" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ consentVersion: "" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ consentVersion: "1999-01-01" }), env)).status, 400);
});

test("intake.js: rejects honeypot spam, missing fields, invalid email, and http jobUrl", async () => {
  assert.equal((await callHandler(buildValidFormData({ website: "http://spam.biz" }))).status, 400);
  assert.equal((await callHandler(buildValidFormData({ fullName: "" }))).status, 400);
  assert.equal((await callHandler(buildValidFormData({ email: "not-an-email" }))).status, 400);
  assert.equal((await callHandler(buildValidFormData({ jobUrl: "http://example.com/job" }))).status, 400);
});

test("intake.js: rejects empty, oversized, unsupported extension, mismatched MIME, and spoofed signatures", async () => {
  const emptyFile = new File([], "resume.pdf", { type: "application/pdf" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: emptyFile }))).status, 400);

  const bigBuf = new Uint8Array(5 * 1024 * 1024 + 1);
  bigBuf.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
  const bigFile = new File([bigBuf], "resume.pdf", { type: "application/pdf" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: bigFile }))).status, 400);

  const exeFile = new File(["MZ"], "malware.exe", { type: "application/octet-stream" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: exeFile }))).status, 400);

  const htmlMime = new File(["plain text"], "resume.txt", { type: "text/html" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: htmlMime }))).status, 400);

  const spoofedPdf = new File(["Not actually a PDF"], "resume.pdf", { type: "application/pdf" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: spoofedPdf }))).status, 400);

  const validDocx = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])], "resume.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  });
  const missingWebhook = await callHandler(buildValidFormData({ resumeFile: validDocx }), {});
  assert.equal(missingWebhook.status, 503);
});

test("intake.js: rejects non-HTTPS webhook (503), upstream redirects/500s (502), and network errors (502) without leaking URL", async () => {
  const httpWebhook = await callHandler(buildValidFormData(), {
    INTAKE_WEBHOOK_URL: "http://insecure.example.org/hook"
  });
  assert.equal(httpWebhook.status, 503);

  const originalFetch = globalThis.fetch;
  const secretUrl = "https://hooks.example.org/secret-token-123";

  try {
    globalThis.fetch = async () => new Response("", { status: 302, headers: { Location: "https://evil.example" } });
    const redirectRes = await callHandler(buildValidFormData(), { INTAKE_WEBHOOK_URL: secretUrl });
    assert.equal(redirectRes.status, 502);
    assert.ok(!(await redirectRes.text()).includes(secretUrl));

    globalThis.fetch = async () => new Response("Internal stack", { status: 500 });
    const failRes = await callHandler(buildValidFormData(), { INTAKE_WEBHOOK_URL: secretUrl });
    assert.equal(failRes.status, 502);
    assert.ok(!(await failRes.text()).includes(secretUrl));

    globalThis.fetch = async () => {
      throw new Error("ECONNREFUSED " + secretUrl);
    };
    const netRes = await callHandler(buildValidFormData(), { INTAKE_WEBHOOK_URL: secretUrl });
    assert.equal(netRes.status, 502);
    assert.ok(!(await netRes.text()).includes(secretUrl));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("intake.js: enforces per-IP rate limit (429 after 5 requests)", async () => {
  const headers = { "CF-Connecting-IP": "203.0.113.77" };
  for (let i = 0; i < 5; i++) {
    const res = await callHandler(buildValidFormData(), {}, headers);
    assert.equal(res.status, 503);
  }
  const limited = await callHandler(buildValidFormData(), {}, headers);
  assert.equal(limited.status, 429);
});
