export const INDIA_TIME_ZONE = 'Asia/Kolkata';

const INDIA_OFFSET_MINUTES = 330; // IST is UTC+05:30 with no daylight saving.
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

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

/** A date rendered as DD Mon YYYY in IST. */
export function formatIndiaDate(value: Date): string {
  const parts = partsOf(value, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return `${parts.day} ${parts.month} ${parts.year}`;
}

/** A date and time rendered as DD Mon YYYY, HH:mm in IST. */
export function formatIndiaDateTime(value: Date): string {
  const parts = partsOf(value, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`;
}

function parseDay(day: string): { year: number; month: number; date: number } {
  const match = DAY_PATTERN.exec(day);
  if (!match) {
    throw new Error(`Invalid day "${day}"; expected YYYY-MM-DD.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, date));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== date
  ) {
    throw new Error(`Invalid day "${day}"; expected a real YYYY-MM-DD date.`);
  }

  return { year, month, date };
}

/** The UTC instant at which an IST calendar day starts. */
export function indiaDayStartUtc(day: string): Date {
  const { year, month, date } = parseDay(day);
  return new Date(
    Date.UTC(year, month - 1, date) - INDIA_OFFSET_MINUTES * 60 * 1000,
  );
}

/** The UTC instant at which the next IST calendar day starts (exclusive). */
export function indiaDayEndUtcExclusive(day: string): Date {
  return new Date(indiaDayStartUtc(day).getTime() + 24 * 60 * 60 * 1000);
}
