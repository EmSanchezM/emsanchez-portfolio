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

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function verifyTurnstile(token: string, secret: string, ip: string | null): Promise<boolean> {
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body,
  });
  if (!res.ok) return false;
  const outcome = (await res.json()) as { success?: boolean };
  return outcome.success === true;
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

  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) {
    return json(413, { ok: false, error: "too_large" });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { ok: false, error: "invalid_body" });
  }

  const fields: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") fields[key] = value;
  }

  const result = validateLead(fields);
  if (!result.ok) {
    // Pretend success to bots so they do not retry with a different payload.
    if (result.spam) return json(200, { ok: true });
    return json(422, { ok: false, error: "invalid", fields: result.errors });
  }

  const token = fields["cf-turnstile-response"];
  const human =
    typeof token === "string" &&
    token !== "" &&
    (await verifyTurnstile(token, TURNSTILE_SECRET_KEY, request.headers.get("CF-Connecting-IP")));
  if (!human) return json(403, { ok: false, error: "captcha" });

  const email = buildLeadEmail(result.lead, { from: CONTACT_FROM_EMAIL, to: CONTACT_TO_EMAIL });
  const sent = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(email),
  });
  if (!sent.ok) {
    console.error(`contact: Resend responded ${sent.status}`);
    return json(502, { ok: false, error: "send_failed" });
  }

  return json(200, { ok: true });
}
