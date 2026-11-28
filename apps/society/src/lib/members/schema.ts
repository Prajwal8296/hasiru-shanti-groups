import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).nullish();

/**
 * Form inputs send empty strings for optional fields; normalize those to
 * `undefined` before validation so the service can store SQL NULL.
 */
function blankToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

/** Indian PAN: five letters, four digits, one letter (e.g. ABCDE1234F). */
const panSchema = z.preprocess(
  blankToUndefined,
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Invalid PAN format')
    .nullish(),
);

/** Every field stored on a member record, including the branch-scoped number. */
export const memberSchema = z.object({
  memberNo: z.string().trim().min(1, 'Member number is required').max(32),
  branchId: z.uuid(),
  groupId: z.uuid().nullish(),
  name: z.string().trim().min(1, 'Name is required').max(120),
  guardianName: optionalText(120),
  seniorCitizen: z.boolean(),
  enrollDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the YYYY-MM-DD date format'),
  aadhaarOrGst: z.preprocess(blankToUndefined, optionalText(64)),
  pan: panSchema,
  kycStatus: z.enum(['pending', 'verified', 'rejected']),
  mobile: z
    .string()
    .trim()
    .regex(/^[6-9][0-9]{9}$/, 'Enter a valid 10-digit mobile number'),
  status: z.enum(['active', 'inactive']),
});

/**
 * Creation may omit the member number: the service assigns the next
 * branch-scoped sequence with `formatMemberNo`.
 */
export const createMemberSchema = memberSchema.omit({ memberNo: true }).extend({
  memberNo: z.string().trim().max(32).optional(),
});

/** Updates are partial so a caller can change one field (e.g. KYC status). */
export const updateMemberSchema = createMemberSchema.partial();

export type MemberInput = z.infer<typeof memberSchema>;
export type CreateMemberInput = z.input<typeof createMemberSchema>;
export type UpdateMemberInput = z.input<typeof updateMemberSchema>;
