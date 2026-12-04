import { defaultLocale, locales, type Locale } from "@/i18n/ui";
import type enEducation from "@/data/en/education.json";
import type enExperiences from "@/data/en/profesional-experience.json";
import type enProjects from "@/data/en/projects.json";
import type enServices from "@/data/en/services.json";
import { categories, services } from "@/server/contact";

// English data defines the shape every locale must follow.
export type Education = (typeof enEducation)[number];
export type Experience = (typeof enExperiences)[number];
export type Project = (typeof enProjects)[number];
export type Services = typeof enServices;

type DataFile = "education" | "profesional-experience" | "projects" | "services";
const dataFiles: DataFile[] = ["education", "profesional-experience", "projects", "services"];

const files = import.meta.glob<unknown>("../data/*/*.json", {
  eager: true,
  import: "default",
});

const pathOf = (locale: Locale, file: DataFile) => `../data/${locale}/${file}.json`;

// Fails when a translation drifts from English: same keys, same array lengths, same slugs.
function assertSameShape(base: unknown, other: unknown, where: string): void {
  if (Array.isArray(base)) {
    if (!Array.isArray(other) || other.length !== base.length) {
      throw new Error(`i18n parity: ${where} must be an array of ${base.length} items`);
    }
    base.forEach((item, i) => assertSameShape(item, other[i], `${where}[${i}]`));
    return;
  }
  if (base !== null && typeof base === "object") {
    if (other === null || typeof other !== "object" || Array.isArray(other)) {
      throw new Error(`i18n parity: ${where} must be an object`);
    }
    const baseKeys = Object.keys(base).sort().join(",");
    const otherKeys = Object.keys(other).sort().join(",");
    if (baseKeys !== otherKeys) {
      throw new Error(`i18n parity: ${where} keys differ (${baseKeys} vs ${otherKeys})`);
    }
    for (const [key, value] of Object.entries(base)) {
      const otherValue = (other as Record<string, unknown>)[key];
      if (key === "slug" && value !== otherValue) {
        throw new Error(`i18n parity: ${where}.slug must be "${value}"`);
      }
      assertSameShape(value, otherValue, `${where}.${key}`);
    }
    return;
  }
  if (typeof base !== typeof other) {
    throw new Error(`i18n parity: ${where} must be a ${typeof base}`);
  }
}

for (const locale of locales) {
  if (locale === defaultLocale) continue;
  for (const file of dataFiles) {
    const data = files[pathOf(locale, file)];
    if (!data) throw new Error(`i18n parity: missing src/data/${locale}/${file}.json`);
    assertSameShape(files[pathOf(defaultLocale, file)], data, `${locale}/${file}`);
  }
}

// The form's options must be exactly the values /api/contact accepts, and the
// English labels must match the labels the lead email uses.
function assertSameKeys(expected: Record<string, string>, actual: Record<string, string>, where: string): void {
  const want = Object.keys(expected).sort().join(",");
  const got = Object.keys(actual).sort().join(",");
  if (want !== got) throw new Error(`services form: ${where} keys must be ${want} (got ${got})`);
  for (const [key, label] of Object.entries(expected)) {
    if (actual[key] !== label) throw new Error(`services form: ${where}.${key} must be "${label}"`);
  }
}
const enServicesData = files[pathOf(defaultLocale, "services")] as Services;
assertSameKeys(categories, enServicesData.form.categories, "form.categories");
assertSameKeys(services, enServicesData.form.services, "form.services");

function load<T>(locale: Locale, file: DataFile): T[] {
  return files[pathOf(locale, file)] as T[];
}

export const getEducation = (locale: Locale) =>
  load<Education>(locale, "education");

export const getExperiences = (locale: Locale) =>
  load<Experience>(locale, "profesional-experience");

export const getProjects = (locale: Locale) =>
  load<Project>(locale, "projects");

export const getServices = (locale: Locale) =>
  files[pathOf(locale, "services")] as Services;

// Static paths for detail pages; Astro.currentLocale is not available in getStaticPaths.
export const getProjectPaths = (locale: Locale) =>
  getProjects(locale).map((project) => ({
    params: { slug: project.slug },
    props: { project },
  }));

export const getExperiencePaths = (locale: Locale) =>
  getExperiences(locale)
    .filter((exp) => "engagements" in exp)
    .map((exp) => ({
      params: { slug: exp.slug },
      props: { exp },
    }));
