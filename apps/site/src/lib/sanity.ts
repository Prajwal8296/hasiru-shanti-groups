import type { z } from 'zod';

const projectId = process.env.SANITY_PROJECT_ID;
const dataset = process.env.SANITY_DATASET || 'production';
const apiVersion = '2026-11-01';

/**
 * Returns typed documents from Sanity. Without credentials the site builds with
 * an empty corpus, so local development and CI do not depend on the CMS.
 */
export async function fetchDocuments<T extends z.ZodType>(
  type: string,
  schema: T,
): Promise<z.infer<T>[]> {
  if (!projectId) return [];

  const url = `https://${projectId}.api.sanity.io/v${apiVersion}/data/query/${dataset}?query=${encodeURIComponent(`*[_type == "${type}"]`)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Sanity query failed for ${type}: ${response.status}`);
  }

  const payload = (await response.json()) as { result: unknown[] };
  return payload.result.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}
