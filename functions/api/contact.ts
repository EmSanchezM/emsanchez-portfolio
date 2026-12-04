// POST /api/contact — Cloudflare Pages Function.
// Validates a lead, verifies the Turnstile token and emails the lead through Resend.
// Secrets come from Pages environment variables, never from the repo.
import { buildLeadEmail, validateLead } from "../../src/server/contact.ts";

interface Env {
  RESEND_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  CONTACT_TO_EMAIL?: string;
  CONTACT_FROM_EMAIL?: string;
}

interface Context {
  request: Request;
  env: Env;
}

const MAX_BODY_BYTES = 20_000;
const UPSTREAM_TIMEOUT_MS = 10_000;

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

type Verdict = "human" | "rejected" | "unavailable";

// An outage is reported as "unavailable" so it is never mistaken for a bot.
async function verifyTurnstile(token: string, secret: string, ip: string | null): Promise<Verdict> {
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`contact: Turnstile responded ${res.status}`);
      return "unavailable";
    }
    const outcome = (await res.json()) as { success?: boolean };
    return outcome.success === true ? "human" : "rejected";
  } catch (error) {
    console.error(`contact: Turnstile unreachable: ${String(error)}`);
    return "unavailable";
  }
}

// Reads the body up to the limit, whatever Content-Length claims.
async function readForm(request: Request): Promise<FormData | "too_large" | "invalid"> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) return "too_large";
  try {
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > MAX_BODY_BYTES) return "too_large";
    const contentType = request.headers.get("Content-Type") ?? "";
    return await new Response(buffer, { headers: { "Content-Type": contentType } }).formData();
  } catch {
    return "invalid";
  }
}

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  const { RESEND_API_KEY, TURNSTILE_SECRET_KEY, CONTACT_TO_EMAIL, CONTACT_FROM_EMAIL } = env;
  if (!RESEND_API_KEY || !TURNSTILE_SECRET_KEY || !CONTACT_TO_EMAIL || !CONTACT_FROM_EMAIL) {
    console.error("contact: missing environment configuration");
    return json(500, { ok: false, error: "unavailable" });
  }

  // Only accept posts from this site's own pages.
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json(403, { ok: false, error: "forbidden" });
  }

  const form = await readForm(request);
  if (form === "too_large") return json(413, { ok: false, error: "too_large" });
  if (form === "invalid") return json(400, { ok: false, error: "invalid_body" });

  const fields: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") fields[key] = value;
  }

  const result = validateLead(fields);
  if (!result.ok) {
    // Pretend success to bots so they do not retry with a different payload.
    if (result.spam) {
      console.warn("contact: honeypot submission dropped");
      return json(200, { ok: true });
    }
    return json(422, { ok: false, error: "invalid", fields: result.errors });
  }

  const token = fields["cf-turnstile-response"];
  if (typeof token !== "string" || token === "") return json(403, { ok: false, error: "captcha" });
  const verdict = await verifyTurnstile(token, TURNSTILE_SECRET_KEY, request.headers.get("CF-Connecting-IP"));
  if (verdict === "unavailable") return json(503, { ok: false, error: "unavailable" });
  if (verdict === "rejected") return json(403, { ok: false, error: "captcha" });

  const email = buildLeadEmail(result.lead, { from: CONTACT_FROM_EMAIL, to: CONTACT_TO_EMAIL });
  try {
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(email),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!sent.ok) {
      const detail = (await sent.text().catch(() => "")).slice(0, 300);
      console.error(`contact: Resend responded ${sent.status}: ${detail}`);
      return json(502, { ok: false, error: "send_failed" });
    }
  } catch (error) {
    console.error(`contact: Resend unreachable: ${String(error)}`);
    return json(502, { ok: false, error: "send_failed" });
  }

  return json(200, { ok: true });
}
