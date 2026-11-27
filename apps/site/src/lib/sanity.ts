import type { z } from 'zod';

const projectId = process.env.SANITY_PROJECT_ID;
const dataset = process.env.SANITY_DATASET || 'production';
const apiVersion = '2026-11-01';

function portableTextToPlain(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .map((block) => {
      if (!block || typeof block !== 'object') return '';
      const children = (block as { children?: unknown[] }).children ?? [];
      return children
        .map((child) =>
          child && typeof child === 'object' && 'text' in child ? String((child as { text: string }).text) : '',
        )
        .join('');
    })
    .join('\n');
}

function entitySlug(value: unknown): string {
  if (typeof value === 'string') return value.replace(/^entity\./, '');
  if (value && typeof value === 'object' && '_ref' in value) {
    return String((value as { _ref: string })._ref).split('.').pop() ?? '';
  }
  return '';
}

/** Converts Sanity's native shapes to the flat shapes the site schemas expect. */
export function normalizeSanityDocument(doc: unknown): Record<string, unknown> {
  if (!doc || typeof doc !== 'object') throw new Error('Sanity document is not an object');
  const source = doc as Record<string, unknown>;
  if (typeof source._type !== 'string' || typeof source.title !== 'string') {
    throw new Error(`Invalid Sanity document: ${JSON.stringify(source).slice(0, 200)}`);
  }
  const normalized: Record<string, unknown> = { ...source };
  if ('entity' in source) normalized.entity = entitySlug(source.entity);
  if ('body' in source) normalized.body = portableTextToPlain(source.body);
  if ('attachment' in source && source.attachment && typeof source.attachment === 'object') {
    normalized.attachment = (source.attachment as { url?: string }).url;
  }
  if ('slug' in source && source.slug && typeof source.slug === 'object') {
    normalized.slug = (source.slug as { current?: string }).current ?? '';
  }
  normalized.locale = typeof source.locale === 'string' ? source.locale : 'kn';
  return normalized;
}

/**
 * Returns typed documents from Sanity. Without credentials the site builds with
 * an empty corpus so local development and CI do not depend on the CMS.
 */
export async function fetchDocuments<T extends z.ZodType>(
  type: string,
  schema: T,
): Promise<z.infer<T>[]> {
  if (!projectId) return [];

  const url = `https://${projectId}.api.sanity.io/v${apiVersion}/data/query/${dataset}?query=${encodeURIComponent(`*[_type == "${type}"]`)}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Sanity query failed for ${type}: ${response.status}`);

  const payload = (await response.json()) as { result: unknown[] };
  return payload.result.flatMap((item) => {
    const parsed = schema.safeParse(normalizeSanityDocument(item));
    if (!parsed.success) throw new Error(`Sanity ${type} document failed validation: ${parsed.error.message}`);
    return [parsed.data];
  });
}
