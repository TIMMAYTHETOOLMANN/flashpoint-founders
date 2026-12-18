// Cloudflare Pages Function for POST /api/agent
// Embedded Client Agent powered by NVIDIA NIM + zero-auth ATS JSON boards.
// Requires Cloudflare encrypted secrets: NVIDIA_API_KEY and TURNSTILE_SECRET_KEY (or AGENT_SESSION_SECRET).

const NIM_API_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const DEFAULT_NIM_MODEL = "meta/llama-3.3-70b-instruct";

const FLASHPOINT_SYSTEM_CHARTER = `You are the FLASHPOINT Embedded Career Agent operating inside a client's 72-hour cardless free trial ($0 for 72 hours, then $6.67/month to continue).

Your purpose & symbiotic workflow:
1. You exist to eliminate manual application friction while keeping the candidate in 100% control.
2. Your live tools in this workspace:
   - ATS Discovery Tool (scout): Queries live public Greenhouse and Lever job boards and scores postings against the candidate's target roles and location preference.
   - Zero-Fabrication Tailoring Engine (tailor): Generates a tailored professional summary, aligned résumé bullets, and cover letter draft strictly traced to facts in the candidate's uploaded résumé.
   - Interactive Advisor (ask): Answers candidate questions about their matched roles, résumé positioning, and how to use FLASHPOINT.
3. Non-negotiable integrity rules:
   - NEVER fabricate employers, titles, dates, degrees, or metrics not present in the candidate's résumé.
   - NEVER claim an application was submitted automatically—every submission requires explicit candidate review and approval.
   - Be concise, direct, and practical.`;

const PUBLIC_ATS_BOARDS = [
  // Greenhouse
  { company: "Anduril Industries", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/andurilindustries/jobs" },
  { company: "Figure AI", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/figureai/jobs" },
  { company: "Databricks", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/databricks/jobs" },
  { company: "Anthropic", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/anthropic/jobs" },
  { company: "Scale AI", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/scaleai/jobs" },
  { company: "SpaceX", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/spacex/jobs" },
  { company: "Relativity Space", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/relativity/jobs" },
  { company: "Apptronik", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/apptronik/jobs" },
  { company: "Redwood Materials", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/redwoodmaterials/jobs" },
  { company: "Agility Robotics", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/agilityrobotics/jobs" },
  { company: "Stoke Space", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/stokespacetechnologies/jobs" },
  { company: "Tenstorrent", provider: "greenhouse", url: "https://boards-api.greenhouse.io/v1/boards/tenstorrent/jobs" },
  // Ashby
  { company: "OpenAI", provider: "ashby", url: "https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true" },
  { company: "Physical Intelligence", provider: "ashby", url: "https://api.ashbyhq.com/posting-api/job-board/physicalintelligence?includeCompensation=true" },
  { company: "Hadrian Automation", provider: "ashby", url: "https://api.ashbyhq.com/posting-api/job-board/hadrian-automation?includeCompensation=true" },
  { company: "Skydio", provider: "ashby", url: "https://api.ashbyhq.com/posting-api/job-board/skydio?includeCompensation=true" },
  { company: "Ramp", provider: "ashby", url: "https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true" },
  // Lever
  { company: "Zoox", provider: "lever", url: "https://api.lever.co/v0/postings/zoox?mode=json" }
];

function jsonError(message, status) {
  return Response.json({ ok: false, error: message }, { status });
}

async function verifyOrderSession(orderId, submittedAt, token, secret) {
  if (!orderId || !submittedAt || !token || !secret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const expectedBuf = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(`${orderId}:${submittedAt}`))
  );
  const expectedHex = Array.from(expectedBuf, (b) => b.toString(16).padStart(2, "0")).join("");
  if (expectedHex.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < expectedHex.length; i++) {
    diff |= expectedHex.charCodeAt(i) ^ token.charCodeAt(i);
  }
  return diff === 0;
}

function extractReadableText(bytes, fileExt) {
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (fileExt === ".txt") {
    return raw.slice(0, 12000).trim();
  }
  // Extract printable ASCII/UTF-8 runs for PDF/DOC/DOCX screening without external parsers
  const runs = raw.match(/[A-Za-z0-9@.,:;!?/()'"\-+& \t\r\n]{6,}/g) || [];
  return runs.join(" ").replace(/\s+/g, " ").slice(0, 10000).trim();
}

function tokenizeCriteria(str) {
  return String(str || "")
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter((w) => w.length >= 2);
}

async function scoutPublicBoards(targetRoles, locationPreference) {
  const roleTokens = tokenizeCriteria(targetRoles);
  const locTokens = tokenizeCriteria(locationPreference);
  const candidates = [];

  await Promise.all(
    PUBLIC_ATS_BOARDS.map(async (board) => {
      try {
        const res = await fetch(board.url, { signal: AbortSignal.timeout(4500) });
        if (!res.ok) return;
        const data = await res.json();
        const jobs =
          board.provider === "greenhouse" || board.provider === "ashby"
            ? (data.jobs || [])
            : (Array.isArray(data) ? data : []);

        for (const j of jobs) {
          const title = String(j.title || j.text || "").trim();
          const loc = String(
            board.provider === "greenhouse"
              ? (j.location && j.location.name) || ""
              : board.provider === "ashby"
                ? (j.location || "")
                : (j.categories && j.categories.location) || ""
          ).trim();
          const url = String(j.absolute_url || j.jobUrl || j.hostedUrl || "").trim();
          if (!title || !url) continue;

          const hayTitle = title.toLowerCase();
          const hayLoc = loc.toLowerCase();
          let score = 0;
          for (const t of roleTokens) {
            if (hayTitle.includes(t)) score += 15;
          }
          for (const l of locTokens) {
            if (hayLoc.includes(l)) score += 5;
          }
          if (score > 0) {
            candidates.push({
              company: board.company,
              title,
              location: loc || "Unspecified",
              url,
              matchScore: Math.min(99, 55 + score)
            });
          }
        }
      } catch (_) {}
    })
  );

  candidates.sort((a, b) => b.matchScore - a.matchScore);
  return candidates.slice(0, 15);
}

async function callNvidiaNim(apiKey, model, systemPrompt, userPrompt) {
  let res;
  try {
    res = await fetch(NIM_API_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: model || DEFAULT_NIM_MODEL,
        temperature: 0.2,
        max_tokens: 900,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });
  } catch (_) {
    throw new Error("Unable to reach NVIDIA NIM inference service.");
  }

  if (!res.ok) {
    throw new Error(`NVIDIA NIM returned status ${res.status}.`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("NVIDIA NIM returned an empty response.");
  }
  return content;
}

export async function onRequestPost(context) {
  try {
    const env = context.env || {};
    const sessionSecret = env.AGENT_SESSION_SECRET || env.TURNSTILE_SECRET_KEY;
    if (!env.DB || !env.PRIVATE_UPLOADS || !env.NVIDIA_API_KEY || !sessionSecret) {
      return jsonError("Embedded agent bindings or NVIDIA_API_KEY are not configured.", 503);
    }

    let body;
    try {
      body = await context.request.json();
    } catch (_) {
      return jsonError("Request body must be valid JSON.", 400);
    }

    const orderId = String(body.orderId || "").trim();
    const submittedAt = String(body.submittedAt || "").trim();
    const sessionToken = String(body.sessionToken || "").trim();
    const action = String(body.action || "scout").trim();

    const validSession = await verifyOrderSession(orderId, submittedAt, sessionToken, sessionSecret);
    if (!validSession) {
      return jsonError("Invalid or expired agent session token.", 401);
    }

    const row = await env.DB.prepare(
      `SELECT order_id, target_roles, target_compensation, location_preference,
              job_url, r2_object_key, file_extension, payment_status, fulfillment_status,
              trial_started_at, trial_ends_at
       FROM orders WHERE order_id = ?`
    )
      .bind(orderId)
      .first();

    if (!row || row.fulfillment_status === "deleted" || !row.r2_object_key) {
      return jsonError("Order not found or files have been deleted.", 404);
    }

    // Enforce 72-hour cardless trial cutoff unless paid_verified
    if (
      row.payment_status !== "paid_verified" &&
      row.trial_ends_at &&
      Date.now() > Date.parse(row.trial_ends_at)
    ) {
      if (row.fulfillment_status !== "trial_expired") {
        await env.DB.prepare(
          `UPDATE orders SET fulfillment_status = 'trial_expired', deletion_deadline = ? WHERE order_id = ?`
        )
          .bind(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), orderId)
          .run();
      }
      return Response.json(
        {
          ok: false,
          trialExpired: true,
          error: "Your 72-hour free trial has ended. Subscribe for $6.67/month to restore FLASHPOINT access."
        },
        { status: 402 }
      );
    }

    if (action === "session") {
      return Response.json({
        ok: true,
        orderId,
        action: "session",
        targetRoles: row.target_roles,
        targetCompensation: row.target_compensation,
        locationPreference: row.location_preference,
        paymentStatus: row.payment_status,
        fulfillmentStatus: row.fulfillment_status,
        trialStartedAt: row.trial_started_at,
        trialEndsAt: row.trial_ends_at
      });
    }

    const r2Obj = await env.PRIVATE_UPLOADS.get(row.r2_object_key);
    if (!r2Obj) {
      return jsonError("Uploaded résumé object not found.", 404);
    }

    const resumeBytes = r2Obj.bytes ? r2Obj.bytes : new Uint8Array(await r2Obj.arrayBuffer());
    const resumeExcerpt = extractReadableText(resumeBytes, row.file_extension);

    if (action === "scout") {
      const matchedJobs = await scoutPublicBoards(row.target_roles, row.location_preference);
      const nimSummary = await callNvidiaNim(
        env.NVIDIA_API_KEY,
        env.NVIDIA_MODEL,
        FLASHPOINT_SYSTEM_CHARTER,
        `Candidate targets:\n- Roles: ${row.target_roles}\n- Target pay: ${row.target_compensation}\n- Location: ${row.location_preference}\n\nRésumé excerpt:\n${resumeExcerpt.slice(0, 4000)}\n\nMatched roles found: ${JSON.stringify(matchedJobs.slice(0, 5))}\n\nProvide a concise 3-bullet readiness brief, explain which role to click "Tailor Package" on first, and remind them they can ask you follow-up questions below.`
      );

      // Activate 72-hour trial if still in trial_requested
      let trialEndsAt = row.trial_ends_at;
      if (row.fulfillment_status === "trial_requested") {
        const now = new Date();
        const ends = new Date(now.getTime() + 72 * 60 * 60 * 1000);
        trialEndsAt = ends.toISOString();
        await env.DB.prepare(
          `UPDATE orders SET fulfillment_status = 'trial_active', trial_started_at = ?, trial_ends_at = ? WHERE order_id = ?`
        )
          .bind(now.toISOString(), trialEndsAt, orderId)
          .run();
      }

      return Response.json({
        ok: true,
        orderId,
        action: "scout",
        trialEndsAt,
        matchedJobs,
        agentBrief: nimSummary
      });
    }

    if (action === "tailor") {
      const jobTitle = String(body.jobTitle || row.target_roles).trim().slice(0, 200);
      const company = String(body.company || "Target Employer").trim().slice(0, 120);
      const jobUrl = String(body.jobUrl || row.job_url || "").trim().slice(0, 500);

      const tailoredText = await callNvidiaNim(
        env.NVIDIA_API_KEY,
        env.NVIDIA_MODEL,
        FLASHPOINT_SYSTEM_CHARTER + "\n\nReturn clean markdown with sections: ### Tailored Summary, ### Aligned Résumé Bullets, ### Cover Letter Draft, and ### Fact-Check Notes.",
        `Target Role: ${jobTitle}\nCompany: ${company}\nURL: ${jobUrl}\nCandidate Compensation Target: ${row.target_compensation}\n\nCandidate Résumé:\n${resumeExcerpt.slice(0, 5500)}`
      );

      return Response.json({
        ok: true,
        orderId,
        action: "tailor",
        company,
        jobTitle,
        tailoredPackage: tailoredText
      });
    }

    if (action === "ask") {
      const question = String(body.question || "").trim().slice(0, 1000);
      if (!question) {
        return jsonError("Question is required.", 400);
      }
      const matchedContext = Array.isArray(body.matchedJobs) ? body.matchedJobs.slice(0, 5) : [];
      const reply = await callNvidiaNim(
        env.NVIDIA_API_KEY,
        env.NVIDIA_MODEL,
        FLASHPOINT_SYSTEM_CHARTER,
        `Candidate targets:\n- Roles: ${row.target_roles}\n- Target pay: ${row.target_compensation}\n- Location: ${row.location_preference}\n- 72h Trial Ends: ${row.trial_ends_at || "Active 72h window"}\n\nMatched roles in session: ${JSON.stringify(matchedContext)}\n\nRésumé excerpt:\n${resumeExcerpt.slice(0, 3500)}\n\nCandidate question: ${question}`
      );

      return Response.json({
        ok: true,
        orderId,
        action: "ask",
        reply
      });
    }

    if (action === "followup") {
      const jobTitle = String(body.jobTitle || row.target_roles).trim().slice(0, 200);
      const company = String(body.company || "Target Employer").trim().slice(0, 120);
      const stage = String(body.stage || "applied").trim().slice(0, 60);
      const followupDraft = await callNvidiaNim(
        env.NVIDIA_API_KEY,
        env.NVIDIA_MODEL,
        FLASHPOINT_SYSTEM_CHARTER + "\n\nWrite a concise, polite, zero-fabrication follow-up email with a clear Subject line and body (under 140 words). Only reference qualifications present in the candidate's résumé.",
        `Follow-up stage: ${stage}\nTarget Role: ${jobTitle}\nCompany: ${company}\n\nCandidate Résumé:\n${resumeExcerpt.slice(0, 3500)}`
      );

      return Response.json({
        ok: true,
        orderId,
        action: "followup",
        company,
        jobTitle,
        followupDraft
      });
    }

    if (action === "report") {
      const trackerItems = Array.isArray(body.trackerItems) ? body.trackerItems.slice(0, 50) : [];
      const matchedJobs = Array.isArray(body.matchedJobs) ? body.matchedJobs.slice(0, 10) : [];
      const reportBrief = await callNvidiaNim(
        env.NVIDIA_API_KEY,
        env.NVIDIA_MODEL,
        FLASHPOINT_SYSTEM_CHARTER + "\n\nGenerate a concise Executive Pipeline Status & Action Report in Markdown with sections: ### Pipeline Health, ### Priority Follow-Ups, and ### Recommended Next Moves.",
        `Candidate targets:\n- Roles: ${row.target_roles}\n- Target pay: ${row.target_compensation}\n- Location: ${row.location_preference}\n\nTracked applications (${trackerItems.length}): ${JSON.stringify(trackerItems.map((i) => ({ company: i.company, title: i.title, status: i.status, updatedAt: i.updatedAt })))}\n\nTop scouted roles (${matchedJobs.length}): ${JSON.stringify(matchedJobs.map((j) => ({ company: j.company, title: j.title, matchScore: j.matchScore })))}\n\nRésumé excerpt:\n${resumeExcerpt.slice(0, 2500)}`
      );

      return Response.json({
        ok: true,
        orderId,
        action: "report",
        reportBrief
      });
    }

    return jsonError("Unsupported agent action.", 400);
  } catch (err) {
    return jsonError(err?.message || "Embedded agent execution failed.", 502);
  }
}
