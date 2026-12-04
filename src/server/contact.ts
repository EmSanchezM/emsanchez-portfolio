// Pure lead validation and email building for the /api/contact Pages Function.
// Kept free of runtime APIs so it runs under `node --test` and in Workers alike.

export const categories = {
  "auto-repair": "Auto repair",
  "hardware-store": "Hardware store",
  restaurant: "Restaurant or food",
  retail: "Retail store",
  health: "Clinic or health",
  beauty: "Beauty or wellness",
  "professional-services": "Professional services",
  other: "Other",
} as const;

export const services = {
  website: "Get found and contacted",
  catalog: "Quotes without phone calls",
  menu: "Orders and reservations",
  automation: "Notifications and repetitive tasks",
  other: "Another task",
} as const;

export type Category = keyof typeof categories;
export type Service = keyof typeof services;

export interface Lead {
  name: string;
  business: string;
  email: string;
  phone: string;
  category: Category;
  service: Service;
  message: string;
}

export type LeadResult =
  | { ok: true; lead: Lead }
  | { ok: false; errors: string[]; spam: boolean };

const limits = { name: 100, business: 120, email: 254, phone: 30, message: 2000 } as const;
const required = ["name", "business", "email", "message"] as const;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const has = (record: object, key: string) => Object.hasOwn(record, key);

export function validateLead(input: Record<string, unknown>): LeadResult {
  // Honeypot: hidden from people, filled by bots. The name avoids autofill
  // heuristics (url, website, company) so browsers never fill it for a person.
  if (typeof input.contact_ref === "string" && input.contact_ref.trim() !== "") {
    return { ok: false, errors: [], spam: true };
  }

  const errors: string[] = [];
  const text = (key: keyof typeof limits): string => {
    const value = input[key] ?? "";
    if (typeof value !== "string") {
      errors.push(key);
      return "";
    }
    const trimmed = value.trim();
    if (trimmed.length > limits[key]) errors.push(key);
    else if (trimmed === "" && (required as readonly string[]).includes(key)) errors.push(key);
    return trimmed;
  };

  const lead = {
    name: text("name"),
    business: text("business"),
    email: text("email"),
    phone: text("phone"),
    message: text("message"),
    category: input.category,
    service: input.service,
  };

  if (lead.email !== "" && !errors.includes("email") && !emailPattern.test(lead.email)) {
    errors.push("email");
  }
  if (typeof lead.category !== "string" || !has(categories, lead.category)) errors.push("category");
  if (typeof lead.service !== "string" || !has(services, lead.service)) errors.push("service");

  if (errors.length > 0) return { ok: false, errors, spam: false };
  return { ok: true, lead: lead as Lead };
}

export interface LeadEmail {
  from: string;
  to: string;
  reply_to: string;
  subject: string;
  text: string;
}

export function buildLeadEmail(lead: Lead, route: { from: string; to: string }): LeadEmail {
  const category = categories[lead.category];
  const service = services[lead.service];
  return {
    from: route.from,
    to: route.to,
    reply_to: lead.email,
    subject: `[Lead] ${category} · ${service} — ${lead.business}`,
    text: [
      `Name: ${lead.name}`,
      `Business: ${lead.business}`,
      `Category: ${category}`,
      `Service: ${service}`,
      `Email: ${lead.email}`,
      `Phone: ${lead.phone || "—"}`,
      "",
      lead.message,
    ].join("\n"),
  };
}
