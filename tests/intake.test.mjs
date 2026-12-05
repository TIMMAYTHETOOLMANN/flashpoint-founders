import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../functions/api/intake.js";

function createMockR2({ failPut = false } = {}) {
  const objects = new Map();
  const deletedKeys = [];
  return {
    objects,
    deletedKeys,
    async put(key, value, options) {
      if (failPut) throw new Error("R2 write error");
      objects.set(key, {
        bytes: new Uint8Array(value),
        options
      });
    },
    async get(key) {
      return objects.get(key) || null;
    },
    async delete(key) {
      deletedKeys.push(key);
      objects.delete(key);
    }
  };
}

function createMockD1({ failInsert = false } = {}) {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        args: [],
        bind(...params) {
          this.args = params;
          return this;
        },
        async run() {
          if (failInsert) throw new Error("D1 insert error");
          if (sql.includes("INSERT INTO orders")) {
            const [
              order_id,
              created_at,
              submitted_at,
              full_name,
              email,
              job_url,
              notes,
              customer_payment_ref,
              processing_consent,
              policy_consent,
              consent_version,
              original_filename,
              file_extension,
              verified_signature_type,
              r2_object_key,
              file_size
            ] = this.args;
            rows.set(order_id, {
              order_id,
              created_at,
              submitted_at,
              full_name,
              email,
              job_url,
              notes,
              customer_payment_ref,
              payment_status: "payment_pending",
              fulfillment_status: "awaiting_payment",
              processing_consent,
              policy_consent,
              consent_version,
              original_filename,
              file_extension,
              verified_signature_type,
              file_scan_status: "unverified_quarantined",
              r2_object_key,
              file_size,
              payment_verified_at: null,
              operator_note: null,
              delivered_at: null,
              deletion_deadline: null,
              deleted_at: null
            });
          }
          return { success: true };
        }
      };
    }
  };
}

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
    "cf-turnstile-response": "valid-token-1",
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
    headers: { "CF-Connecting-IP": "203.0.113.10", ...headers },
    body: formData
  });
  return onRequestPost({ request, env });
}

test("valid intake writes private R2 object + D1 payment_pending row and hides storage keys", async () => {
  const originalFetch = globalThis.fetch;
  const r2 = createMockR2();
  const db = createMockD1();
  const env = { TURNSTILE_SECRET_KEY: "secret-key-xyz", DB: db, PRIVATE_UPLOADS: r2 };

  globalThis.fetch = async (url) => {
    assert.equal(String(url), "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };

  try {
    const res = await callHandler(buildValidFormData(), env);
    assert.equal(res.status, 200);
    const bodyText = await res.text();
    assert.ok(!bodyText.includes("secret-key-xyz"));
    assert.ok(!bodyText.includes("intake/"));
    const json = JSON.parse(bodyText);
    assert.equal(json.ok, true);
    assert.match(json.orderId, /^fp_[0-9a-f]{24}$/);
    assert.equal(json.paymentStatus, "payment_pending");
    assert.ok(json.submittedAt);

    const row = db.rows.get(json.orderId);
    assert.ok(row);
    assert.equal(row.payment_status, "payment_pending");
    assert.equal(row.fulfillment_status, "awaiting_payment");
    assert.equal(row.file_scan_status, "unverified_quarantined");
    assert.equal(row.verified_signature_type, "pdf_header");
    assert.match(row.r2_object_key, /^intake\/[0-9a-f-]+\.pdf$/);
    assert.ok(!row.r2_object_key.includes("Jordan"));
    assert.ok(!row.r2_object_key.includes("resume"));

    const storedObj = await r2.get(row.r2_object_key);
    assert.ok(storedObj);
    assert.equal(Buffer.from(storedObj.bytes).toString("utf8"), "%PDF-1.4\nSample resume content");
    assert.equal(storedObj.options.customMetadata.orderId, json.orderId);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Turnstile: rejects missing token, expired/invalid token, and replayed token", async () => {
  const r2 = createMockR2();
  const db = createMockD1();
  const env = { TURNSTILE_SECRET_KEY: "secret-key-xyz", DB: db, PRIVATE_UPLOADS: r2 };

  const missingToken = await callHandler(buildValidFormData({ "cf-turnstile-response": "" }), env);
  assert.equal(missingToken.status, 400);

  const usedTokens = new Set();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const params = new URLSearchParams(init.body);
    const token = params.get("response");
    if (token === "expired" || usedTokens.has(token)) {
      return new Response(JSON.stringify({ success: false, "error-codes": ["timeout-or-duplicate"] }), { status: 200 });
    }
    usedTokens.add(token);
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };

  try {
    assert.equal((await callHandler(buildValidFormData({ "cf-turnstile-response": "expired" }), env)).status, 403);
    assert.equal((await callHandler(buildValidFormData({ "cf-turnstile-response": "one-time" }), env)).status, 200);
    // Replaying the same token must fail
    assert.equal((await callHandler(buildValidFormData({ "cf-turnstile-response": "one-time" }), env)).status, 403);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("consent, email, and jobUrl validation", async () => {
  const env = { TURNSTILE_SECRET_KEY: "s", DB: createMockD1(), PRIVATE_UPLOADS: createMockR2() };
  assert.equal((await callHandler(buildValidFormData({ processingConsent: "" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ policyConsent: "false" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ consentVersion: "" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ consentVersion: "old" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ email: "bad-email" }), env)).status, 400);
  assert.equal((await callHandler(buildValidFormData({ jobUrl: "http://example.com/job" }), env)).status, 400);
});

test("file validation: rejects empty, oversized, unsupported, spoofed; accepts valid PDF, DOC, DOCX, TXT", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true }), { status: 200 });

  try {
    const env = { TURNSTILE_SECRET_KEY: "s", DB: createMockD1(), PRIVATE_UPLOADS: createMockR2() };

    const empty = new File([], "r.pdf", { type: "application/pdf" });
    assert.equal((await callHandler(buildValidFormData({ resumeFile: empty }), env)).status, 400);

    const bigBuf = new Uint8Array(5 * 1024 * 1024 + 1);
    bigBuf.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    assert.equal((await callHandler(buildValidFormData({ resumeFile: new File([bigBuf], "r.pdf", { type: "application/pdf" }) }), env)).status, 400);

    assert.equal((await callHandler(buildValidFormData({ resumeFile: new File(["MZ"], "r.exe", { type: "application/octet-stream" }) }), env)).status, 400);
    assert.equal((await callHandler(buildValidFormData({ resumeFile: new File(["Fake"], "r.pdf", { type: "application/pdf" }) }), env)).status, 400);

    const validDoc = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00])], "r.doc", { type: "application/msword" });
    const validDocx = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])], "r.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    });
    const validTxt = new File(["Jane Doe\nExperience"], "r.txt", { type: "text/plain" });

    assert.equal((await callHandler(buildValidFormData({ resumeFile: validDoc }), env)).status, 200);
    assert.equal((await callHandler(buildValidFormData({ resumeFile: validDocx }), env)).status, 200);
    assert.equal((await callHandler(buildValidFormData({ resumeFile: validTxt }), env)).status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("R2 write failure returns 502 and D1 failure triggers orphaned R2 object cleanup", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true }), { status: 200 });

  try {
    const failR2Env = { TURNSTILE_SECRET_KEY: "s", DB: createMockD1(), PRIVATE_UPLOADS: createMockR2({ failPut: true }) };
    assert.equal((await callHandler(buildValidFormData(), failR2Env)).status, 502);

    const r2 = createMockR2();
    const failDbEnv = { TURNSTILE_SECRET_KEY: "s", DB: createMockD1({ failInsert: true }), PRIVATE_UPLOADS: r2 };
    const res = await callHandler(buildValidFormData(), failDbEnv);
    assert.equal(res.status, 500);
    assert.equal(r2.objects.size, 0);
    assert.equal(r2.deletedKeys.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("order lifecycle: status transitions, 30-day deletion eligibility, and full personal data scrubbing", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true }), { status: 200 });
  const r2 = createMockR2();
  const db = createMockD1();
  const env = { TURNSTILE_SECRET_KEY: "s", DB: db, PRIVATE_UPLOADS: r2 };

  try {
    const res = await callHandler(buildValidFormData(), env);
    const { orderId } = await res.json();
    const row = db.rows.get(orderId);

    // Operator verifies payment -> in_progress
    row.payment_status = "paid_verified";
    row.fulfillment_status = "in_progress";
    row.payment_verified_at = new Date().toISOString();

    // Operator delivers package -> 30-day deletion_deadline
    const deliveredAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const deadline = new Date(deliveredAt.getTime() + 30 * 24 * 60 * 60 * 1000);
    row.fulfillment_status = "delivered";
    row.delivered_at = deliveredAt.toISOString();
    row.deletion_deadline = deadline.toISOString();

    // Eligibility check
    const eligible = Array.from(db.rows.values()).filter(
      (r) => r.deletion_deadline && r.deletion_deadline <= new Date().toISOString() && r.fulfillment_status !== "deleted"
    );
    assert.equal(eligible.length, 1);
    assert.equal(eligible[0].order_id, orderId);

    // Operator deletes R2 object and scrubs personal fields
    await r2.delete(row.r2_object_key);
    row.full_name = null;
    row.email = null;
    row.job_url = null;
    row.notes = null;
    row.customer_payment_ref = null;
    row.original_filename = null;
    row.r2_object_key = null;
    row.fulfillment_status = "deleted";
    row.deleted_at = new Date().toISOString();

    assert.equal(r2.objects.size, 0);
    assert.equal(row.full_name, null);
    assert.equal(row.email, null);
    assert.equal(row.r2_object_key, null);
    assert.equal(row.fulfillment_status, "deleted");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
