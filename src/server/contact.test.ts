import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLeadEmail, validateLead } from "./contact.ts";

const valid = {
  name: "Ana López",
  business: "Ferretería Cáceres",
  email: "ana@example.com",
  phone: "9990-4994",
  category: "hardware-store",
  service: "catalog",
  message: "We want customers to request quotes online.",
  contact_ref: "",
};

test("accepts a complete lead and trims its fields", () => {
  const result = validateLead({ ...valid, name: "  Ana López  " });
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.lead.name, "Ana López");
});

test("phone is optional", () => {
  const result = validateLead({ ...valid, phone: "" });
  assert.equal(result.ok, true);
});

test("rejects missing required fields", () => {
  const result = validateLead({ ...valid, name: "", email: "" });
  assert.equal(result.ok, false);
  assert.deepEqual(!result.ok && result.errors.sort(), ["email", "name"]);
});

test("rejects an invalid email", () => {
  const result = validateLead({ ...valid, email: "not-an-email" });
  assert.deepEqual(!result.ok && result.errors, ["email"]);
});

test("rejects unknown category and service values", () => {
  const result = validateLead({ ...valid, category: "casino", service: "hacking" });
  assert.deepEqual(!result.ok && result.errors.sort(), ["category", "service"]);
});

test("rejects fields over their length limit", () => {
  const result = validateLead({ ...valid, message: "x".repeat(2001) });
  assert.deepEqual(!result.ok && result.errors, ["message"]);
});

test("flags a filled honeypot as spam", () => {
  const result = validateLead({ ...valid, contact_ref: "http://spam.example" });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.spam, true);
});

test("rejects non-string values", () => {
  const result = validateLead({ ...valid, name: 42 as unknown as string });
  assert.deepEqual(!result.ok && result.errors, ["name"]);
});

test("email subject carries category and service; reply goes to the lead", () => {
  const result = validateLead(valid);
  assert.ok(result.ok);
  const email = buildLeadEmail(result.lead, {
    from: "Leads <leads@emsanchez.com>",
    to: "owner@example.com",
  });
  assert.equal(
    email.subject,
    "[Lead] Hardware store · Quotes without phone calls — Ferretería Cáceres",
  );
  assert.equal(email.reply_to, "ana@example.com");
  assert.equal(email.to, "owner@example.com");
  assert.match(email.text, /Phone: 9990-4994/);
  assert.match(email.text, /We want customers to request quotes online\./);
});
