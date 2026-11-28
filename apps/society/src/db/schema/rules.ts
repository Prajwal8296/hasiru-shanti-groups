import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { branches } from './society';
import { users } from './users';

/**
 * Rates are integer basis points and charges are integer paise, both stored as
 * decimal-digit strings inside jsonb and checked by the migration. No defaults:
 * money movement stays gated until rules are verified.
 */
export const ruleConfigs = pgTable('rule_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id, { onDelete: 'restrict' }),
  savingsRateBps: integer('savings_rate_bps'),
  fdRatesBps: jsonb('fd_rates_bps').$type<
    Array<{ tenorMonths: string; rateBps: string }>
  >(),
  rdRateBps: integer('rd_rate_bps'),
  penaltyBps: integer('penalty_bps'),
  chargeSchedule: jsonb('charge_schedule').$type<Array<{ code: string; paise: string }>>(),
  emiMethod: text('emi_method'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ruleVerifications = pgTable('rule_verifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  configId: uuid('config_id')
    .notNull()
    .references(() => ruleConfigs.id, { onDelete: 'restrict' }),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branches.id, { onDelete: 'restrict' }),
  verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull().defaultNow(),
  notes: text('notes'),
});
