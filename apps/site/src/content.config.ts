import { z } from 'zod';

/** Astro requires this export; content is fetched from Sanity at build time. */
export const collections = {};

const locale = z.enum(['kn', 'en', 'hi']);
const entitySlug = z.enum(['cooperative', 'trust', 'company']);

export const entitySchema = z.object({
  slug: entitySlug,
  legalName: z.string().min(1),
  registrationNo: z.string().min(1),
  registrationAuthority: z.string().min(1),
  regulator: z.string().min(1),
  registeredAddress: z.string().min(1),
  phone: z.string().min(1),
  grievanceOfficer: z.string().min(1),
  inbox: z.string().min(1),
  accentColour: z.string().min(1),
  nav: z.array(z.object({ label: z.string(), href: z.string() })),
  disclaimer: z.string().min(1),
});

export const pageSchema = z.object({
  title: z.string().min(1),
  slug: z.string().min(1),
  entity: entitySlug.or(z.literal('shared')),
  body: z.string(),
  locale,
  seo: z.object({ title: z.string(), description: z.string() }).optional(),
});

export const noticeSchema = z.object({
  title: z.string().min(1),
  entity: entitySlug,
  date: z.string().min(1),
  pinned: z.boolean().default(false),
  body: z.string(),
  attachment: z.string().optional(),
  locale,
});

export const documentSchema = z.object({
  title: z.string().min(1),
  entity: entitySlug,
  file: z.string().min(1),
  classification: z.string().min(1),
  public: z.boolean().default(true),
  effectiveDate: z.string().optional(),
  locale,
});

export const personSchema = z.object({
  name: z.string().min(1),
  role: z.string().min(1),
  entities: z.array(entitySlug),
  photo: z.string().optional(),
  bio: z.string().optional(),
  locale,
});

export const productSchema = z.object({
  name: z.string().min(1),
  entity: entitySlug,
  kind: z.enum(['deposit', 'loan', 'scheme', 'service']),
  eligibility: z.string(),
  documents: z.array(z.string()),
  rates: z.string().optional(),
  locale,
});

export type EntityRecord = z.infer<typeof entitySchema>;
export type Page = z.infer<typeof pageSchema>;
export type Notice = z.infer<typeof noticeSchema>;
export type DocumentRecord = z.infer<typeof documentSchema>;
export type Person = z.infer<typeof personSchema>;
export type Product = z.infer<typeof productSchema>;
