import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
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
    const file = new File(["Sample resume content"], "resume.pdf", { type: "application/pdf" });
    fd.set("resumeFile", file);
  } else if (overrides.resumeFile) {
    fd.set("resumeFile", overrides.resumeFile);
  }
  return fd;
}

async function callHandler(formData, env = {}) {
  const request = new Request("https://example.pages.dev/api/intake", {
    method: "POST",
    body: formData
  });
  return onRequestPost({ request, env });
}

test("intake.js: valid submission succeeds and forwards consent, timestamp, and intact file", async () => {
  let receivedBodyText = "";
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    receivedBodyText = Buffer.concat(chunks).toString("utf8");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ received: true }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const res = await callHandler(buildValidFormData(), {
      INTAKE_WEBHOOK_URL: `http://127.0.0.1:${port}/hook`
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.ok(json.submittedAt);
    assert.match(receivedBodyText, /name="processingConsent"\r\n\r\naccepted/);
    assert.match(receivedBodyText, /name="policyConsent"\r\n\r\naccepted/);
    assert.match(receivedBodyText, /name="consentVersion"\r\n\r\n2026-12-05-v1/);
    assert.match(receivedBodyText, /Sample resume content/);
  } finally {
    server.close();
  }
});

test("intake.js: rejects missing or false consent", async () => {
  const res1 = await callHandler(buildValidFormData({ processingConsent: "" }), {
    INTAKE_WEBHOOK_URL: "http://127.0.0.1:1/unused"
  });
  assert.equal(res1.status, 400);

  const res2 = await callHandler(buildValidFormData({ policyConsent: "false" }), {
    INTAKE_WEBHOOK_URL: "http://127.0.0.1:1/unused"
  });
  assert.equal(res2.status, 400);
});

test("intake.js: rejects honeypot spam, missing fields, invalid email, and http jobUrl", async () => {
  const spam = await callHandler(buildValidFormData({ website: "http://spam.biz" }));
  assert.equal(spam.status, 400);

  const missing = await callHandler(buildValidFormData({ fullName: "" }));
  assert.equal(missing.status, 400);

  const badEmail = await callHandler(buildValidFormData({ email: "not-an-email" }));
  assert.equal(badEmail.status, 400);

  const httpUrl = await callHandler(buildValidFormData({ jobUrl: "http://example.com/job" }));
  assert.equal(httpUrl.status, 400);
});

test("intake.js: rejects empty, oversized, unsupported extension, and mismatched MIME files", async () => {
  const emptyFile = new File([], "resume.pdf", { type: "application/pdf" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: emptyFile }))).status, 400);

  const bigBuf = new Uint8Array(5 * 1024 * 1024 + 1);
  const bigFile = new File([bigBuf], "resume.pdf", { type: "application/pdf" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: bigFile }))).status, 400);

  const exeFile = new File(["MZ"], "malware.exe", { type: "application/octet-stream" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: exeFile }))).status, 400);

  const htmlMime = new File(["<script>"], "resume.txt", { type: "text/html" });
  assert.equal((await callHandler(buildValidFormData({ resumeFile: htmlMime }))).status, 400);
});

test("intake.js: missing webhook returns 503 and failed/unreachable webhook returns 502 without leaking URL", async () => {
  const noConfig = await callHandler(buildValidFormData(), {});
  assert.equal(noConfig.status, 503);

  const server = http.createServer((_req, res) => {
    res.writeHead(500);
    res.end("Internal secret stack");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const secretUrl = `http://127.0.0.1:${port}/secret-hook`;

  try {
    const failedUpstream = await callHandler(buildValidFormData(), { INTAKE_WEBHOOK_URL: secretUrl });
    assert.equal(failedUpstream.status, 502);
    const bodyText = await failedUpstream.text();
    assert.ok(!bodyText.includes(secretUrl));
  } finally {
    server.close();
  }

  const unreachable = await callHandler(buildValidFormData(), {
    INTAKE_WEBHOOK_URL: "http://127.0.0.1:1/unreachable"
  });
  assert.equal(unreachable.status, 502);
  const unreachText = await unreachable.text();
  assert.ok(!unreachText.includes("127.0.0.1:1"));
});
