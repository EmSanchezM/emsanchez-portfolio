import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../../functions/api/contact.ts";

const env = {
  RESEND_API_KEY: "re_test",
  TURNSTILE_SECRET_KEY: "secret",
  CONTACT_TO_EMAIL: "owner@example.com",
  CONTACT_FROM_EMAIL: "Leads <leads@example.com>",
};

const lead = {
  name: "Ana",
  business: "Ferretería Cáceres",
  email: "ana@example.com",
  category: "hardware-store",
  service: "catalog",
  message: "Hola",
  "cf-turnstile-response": "token",
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Upstream = (url: string) => Response | Promise<Response>;
const calls: string[] = [];
function stubFetch(upstream: Upstream) {
  calls.length = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    return upstream(url);
  }) as typeof fetch;
}

const turnstileOk = () => Response.json({ success: true });

function post(fields: Record<string, string>, headers: Record<string, string> = {}) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  return new Request("https://emsanchez.com/api/contact", { method: "POST", body, headers });
}

async function call(request: Request, environment: Record<string, string | undefined> = env) {
  const res = await onRequestPost({ request, env: environment });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test("sends a valid lead and returns ok", async () => {
  stubFetch((url) => (url.includes("turnstile") ? turnstileOk() : Response.json({ id: "1" })));
  const res = await call(post(lead));
  assert.deepEqual(res, { status: 200, body: { ok: true } });
  assert.equal(calls.length, 2);
});

test("returns 500 when configuration is missing", async () => {
  const res = await call(post(lead), { ...env, RESEND_API_KEY: undefined });
  assert.deepEqual(res, { status: 500, body: { ok: false, error: "unavailable" } });
});

test("rejects a foreign origin", async () => {
  const res = await call(post(lead, { Origin: "https://evil.example" }));
  assert.deepEqual(res, { status: 403, body: { ok: false, error: "forbidden" } });
});

test("rejects a body over the limit even without Content-Length", async () => {
  const big = new TextEncoder().encode("x".repeat(25_000));
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(big);
      controller.close();
    },
  });
  const request = new Request("https://emsanchez.com/api/contact", {
    method: "POST",
    body: stream,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    duplex: "half",
  } as RequestInit);
  const res = await call(request);
  assert.deepEqual(res, { status: 413, body: { ok: false, error: "too_large" } });
});

test("returns 422 with the invalid fields", async () => {
  const res = await call(post({ ...lead, email: "bad" }));
  assert.deepEqual(res, { status: 422, body: { ok: false, error: "invalid", fields: ["email"] } });
});

test("answers ok to the honeypot without sending", async () => {
  stubFetch(() => {
    throw new Error("must not be called");
  });
  const res = await call(post({ ...lead, contact_ref: "bot" }));
  assert.deepEqual(res, { status: 200, body: { ok: true } });
  assert.equal(calls.length, 0);
});

test("rejects a missing or failed captcha", async () => {
  stubFetch(() => Response.json({ success: false }));
  const missing = await call(post({ ...lead, "cf-turnstile-response": "" }));
  const failed = await call(post(lead));
  assert.deepEqual(missing, { status: 403, body: { ok: false, error: "captcha" } });
  assert.deepEqual(failed, { status: 403, body: { ok: false, error: "captcha" } });
});

test("reports Turnstile outages as unavailable, not as a captcha failure", async () => {
  stubFetch(() => {
    throw new TypeError("network down");
  });
  const thrown = await call(post(lead));
  stubFetch(() => new Response("bad gateway", { status: 502 }));
  const upstream = await call(post(lead));
  assert.deepEqual(thrown, { status: 503, body: { ok: false, error: "unavailable" } });
  assert.deepEqual(upstream, { status: 503, body: { ok: false, error: "unavailable" } });
});

test("returns send_failed JSON when Resend errors or throws", async () => {
  stubFetch((url) =>
    url.includes("turnstile") ? turnstileOk() : Response.json({ message: "domain not verified" }, { status: 403 }),
  );
  const rejected = await call(post(lead));
  stubFetch((url) => {
    if (url.includes("turnstile")) return turnstileOk();
    throw new TypeError("connection reset");
  });
  const thrown = await call(post(lead));
  assert.deepEqual(rejected, { status: 502, body: { ok: false, error: "send_failed" } });
  assert.deepEqual(thrown, { status: 502, body: { ok: false, error: "send_failed" } });
});
