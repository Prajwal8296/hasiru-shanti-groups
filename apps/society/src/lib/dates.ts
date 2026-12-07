export const INDIA_TIME_ZONE = 'Asia/Kolkata';

function partsOf(
  value: Date,
  options: Intl.DateTimeFormatOptions,
): Record<string, string> {
  const formatter = new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIA_TIME_ZONE,
    ...options,
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(value)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return parts;
}

/** The current IST calendar day as YYYY-MM-DD. */
export function todayInIndia(now: Date = new Date()): string {
  const parts = partsOf(now, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return `${parts.year}-${parts.month}-${parts.day}`;
}
