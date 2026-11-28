import { z } from 'zod';
import { ruleConfigs } from '../../db/schema';

export type RuleConfig = typeof ruleConfigs.$inferSelect;

/**
 * The jsonb rate and charge columns store decimal-digit strings, enforced by
 * the migration CHECK constraints; numbers and fractions are rejected there.
 * Normalize numeric/bigint inputs to that storage shape before validating it,
 * so callers can think in basis points and paise without writing invalid jsonb.
 */
function normalizeDigits(value: unknown): unknown {
  if (typeof value === 'bigint' || (typeof value === 'number' && Number.isFinite(value))) {
    return value.toString();
  }
  return value;
}

function digitString(max?: number) {
  const digits = z
    .string()
    .regex(/^\d+$/, 'Must be a non-negative whole number written as digits');
  return z.preprocess(
    normalizeDigits,
    max === undefined
      ? digits
      : digits.refine((value) => Number(value) <= max, `Value must not exceed ${max}`),
  );
}

/** A basis point rate cannot exceed 100% (10000 bps). */
const bps = z.number().int().min(0).max(10_000, 'A rate cannot exceed 10000 basis points');

const chargeCode = z
  .string()
  .trim()
  .min(1, 'Charge code is required')
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens or underscores for the code');

/**
 * Every field is optional: a fresh database has no rates at all, and money
 * movement stays disabled until a config is saved and verified.
 */
export const rulesSchema = z.object({
  branchId: z.uuid(),
  savingsRateBps: bps.optional(),
  fdRatesBps: z
    .array(
      z.object({
        tenorMonths: digitString(),
        rateBps: digitString(10_000),
      }),
    )
    .optional(),
  rdRateBps: bps.optional(),
  penaltyBps: bps.optional(),
  chargeSchedule: z
    .array(
      z.object({
        code: chargeCode,
        paise: digitString(),
      }),
    )
    .optional(),
  emiMethod: z.enum(['reducing', 'flat']).optional(),
});

export type SaveRulesInput = z.input<typeof rulesSchema>;
export type RulesInput = z.output<typeof rulesSchema>;
