import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost as intakePost } from "../functions/api/intake.js";
import { onRequestPost as agentPost } from "../functions/api/agent.js";

function createInMemoryEnv() {
  const r2Objects = new Map();
  const dbRows = new Map();

  const PRIVATE_UPLOADS = {
    async put(key, value, options) {
      r2Objects.set(key, { bytes: new Uint8Array(value), options });
    },
    async get(key) {
      return r2Objects.get(key) || null;
    },
    async delete(key) {
      r2Objects.delete(key);
    }
  };

  const DB = {
    rows: dbRows,
    prepare(sql) {
      return {
        args: [],
        bind(...params) {
          this.args = params;
          return this;
        },
        async run() {
          if (sql.includes("INSERT INTO orders")) {
            const [
              order_id, created_at, submitted_at, full_name, email,
              target_roles, target_compensation, location_preference,
              job_url, notes, processing_consent, policy_consent, consent_version,
              original_filename, file_extension, verified_signature_type,
              r2_object_key, file_size
            ] = this.args;
            dbRows.set(order_id, {
              order_id, created_at, submitted_at, full_name, email,
              target_roles, target_compensation, location_preference,
              job_url, notes,
              payment_status: "trial_no_card",
              fulfillment_status: "trial_requested",
              processing_consent, policy_consent, consent_version,
              original_filename, file_extension, verified_signature_type,
              r2_object_key, file_size,
              trial_started_at: null,
              trial_ends_at: null,
              deletion_deadline: null
            });
          } else if (sql.includes("UPDATE orders SET fulfillment_status = 'trial_active'")) {
            const [startedAt, endsAt, orderId] = this.args;
            const row = dbRows.get(orderId);
            if (row) {
              row.fulfillment_status = "trial_active";
              row.trial_started_at = startedAt;
              row.trial_ends_at = endsAt;
            }
          } else if (sql.includes("UPDATE orders SET fulfillment_status = 'trial_expired'")) {
            const [deadline, orderId] = this.args;
            const row = dbRows.get(orderId);
            if (row) {
              row.fulfillment_status = "trial_expired";
              row.deletion_deadline = deadline;
            }
          }
          return { success: true };
        },
        async first() {
          return dbRows.get(this.args[0]) || null;
        }
      };
    }
  };

  return {
    TURNSTILE_SECRET_KEY: "turnstile-secret-test",
    NVIDIA_API_KEY: "nvapi-unit-test-placeholder",
    DB,
    PRIVATE_UPLOADS
  };
}

test("embedded agent: intake issues sessionToken, rejects tampered tokens, scouts & tailors via NVIDIA NIM", async () => {
  const env = createInMemoryEnv();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("challenges.cloudflare.com/turnstile")) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (u.includes("boards-api.greenhouse.io")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              title: "Senior Automation Engineer",
              location: { name: "Remote US" },
              absolute_url: "https://boards.greenhouse.io/example/jobs/1"
            }
          ]
        }),
        { status: 200 }
      );
    }
    if (u.includes("api.lever.co")) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes("integrate.api.nvidia.com")) {
      assert.equal(init.headers.Authorization, "Bearer nvapi-unit-test-placeholder");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "### Tailored Summary\nVerified automation engineer." } }]
        }),
        { status: 200 }
      );
    }
    throw new Error("Unexpected fetch: " + u);
  };

  try {
    const fd = new FormData();
    fd.set("fullName", "Jordan Vance");
    fd.set("email", "jordan@example.org");
    fd.set("targetRoles", "Automation Engineer");
    fd.set("targetCompensation", "$125k");
    fd.set("locationPreference", "Remote US");
    fd.set("processingConsent", "accepted");
    fd.set("policyConsent", "accepted");
    fd.set("consentVersion", "2026-12-05-v1");
    fd.set("cf-turnstile-response", "tok");
    fd.set("website", "");
    fd.set("resumeFile", new File(["Automation Engineer with 6 years PLC & Python experience."], "resume.txt", { type: "text/plain" }));

    const intakeRes = await intakePost({
      request: new Request("https://example.pages.dev/api/intake", { method: "POST", body: fd }),
      env
    });
    assert.equal(intakeRes.status, 200);
    const intakeJson = await intakeRes.json();
    assert.ok(intakeJson.sessionToken);

    // Tampered sessionToken rejected with 401
    const badAuth = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: "0".repeat(64),
          action: "scout"
        })
      }),
      env
    });
    assert.equal(badAuth.status, 401);

    // Valid scout action succeeds and activates trial
    const scoutRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "scout"
        })
      }),
      env
    });
    assert.equal(scoutRes.status, 200);
    const scoutText = await scoutRes.text();
    assert.ok(!scoutText.includes("nvapi-"));
    assert.ok(!scoutText.includes("intake/"));
    const scoutJson = JSON.parse(scoutText);
    assert.equal(scoutJson.ok, true);
    assert.ok(scoutJson.matchedJobs.length >= 1);
    assert.equal(env.DB.rows.get(intakeJson.orderId).fulfillment_status, "trial_active");

    // Valid tailor action succeeds
    const tailorRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "tailor",
          company: "Anduril",
          jobTitle: "Senior Automation Engineer"
        })
      }),
      env
    });
    assert.equal(tailorRes.status, 200);
    const tailorJson = await tailorRes.json();
    assert.match(tailorJson.tailoredPackage, /Tailored Summary/);

    // Valid ask action succeeds
    const askRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "ask",
          question: "Which role fits best?"
        })
      }),
      env
    });
    assert.equal(askRes.status, 200);
    const askJson = await askRes.json();
    assert.equal(askJson.ok, true);
    assert.ok(askJson.reply);

    // Valid session action returns order metadata
    const sessionRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "session"
        })
      }),
      env
    });
    assert.equal(sessionRes.status, 200);
    const sessionJson = await sessionRes.json();
    assert.equal(sessionJson.ok, true);
    assert.equal(sessionJson.action, "session");
    assert.equal(sessionJson.paymentStatus, "trial_no_card");

    // Valid followup action returns draft
    const followupRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "followup",
          company: "Anduril",
          jobTitle: "Senior Automation Engineer",
          stage: "Applied"
        })
      }),
      env
    });
    assert.equal(followupRes.status, 200);
    const followupJson = await followupRes.json();
    assert.equal(followupJson.ok, true);
    assert.ok(followupJson.followupDraft);

    // Executive status report generation
    const reportRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "report",
          trackerItems: [
            { company: "Anduril Industries", title: "Senior Automation Engineer", status: "Applied", updatedAt: new Date().toISOString() }
          ],
          matchedJobs: scoutJson.matchedJobs
        })
      }),
      env
    });
    assert.equal(reportRes.status, 200);
    const reportJson = await reportRes.json();
    assert.equal(reportJson.ok, true);
    assert.equal(reportJson.action, "report");
    assert.ok(reportJson.reportBrief);

    // Expired 72-hour trial returns 402 and marks trial_expired
    env.DB.rows.get(intakeJson.orderId).trial_ends_at = new Date(Date.now() - 60_000).toISOString();
    const expiredRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "scout"
        })
      }),
      env
    });
    assert.equal(expiredRes.status, 402);
    assert.equal(env.DB.rows.get(intakeJson.orderId).fulfillment_status, "trial_expired");

    // Missing NVIDIA_API_KEY returns 503
    const noKeyRes = await agentPost({
      request: new Request("https://example.pages.dev/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: intakeJson.orderId,
          submittedAt: intakeJson.submittedAt,
          sessionToken: intakeJson.sessionToken,
          action: "scout"
        })
      }),
      env: { ...env, NVIDIA_API_KEY: "" }
    });
    assert.equal(noKeyRes.status, 503);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
