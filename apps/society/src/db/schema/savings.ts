import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { branches, members, society } from './society';
import { users } from './users';
import { vouchers } from './ledger';

export const savingTransactionType = pgEnum('saving_transaction_type', [
  'deposit',
  'withdrawal',
  'reversal',
]);

export const savingSchemes = pgTable(
  'saving_schemes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    societyId: uuid('society_id')
      .notNull()
      .references(() => society.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    rateBps: integer('rate_bps').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('saving_schemes_branch_code_unique').on(table.branchId, table.code)],
);

export const savingAccounts = pgTable(
  'saving_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'restrict' }),
    schemeId: uuid('scheme_id')
      .notNull()
      .references(() => savingSchemes.id, { onDelete: 'restrict' }),
    accountNo: text('account_no').notNull(),
    status: text('status').notNull().default('active'),
    balancePaise: bigint('balance_paise', { mode: 'bigint' }).notNull().default(0n),
    openedOn: date('opened_on', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('saving_accounts_branch_account_no_unique').on(table.branchId, table.accountNo),
    index('saving_accounts_member_id_branch_id_idx').on(table.memberId, table.branchId),
  ],
);

export const savingTransactions = pgTable(
  'saving_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => savingAccounts.id, { onDelete: 'restrict' }),
    voucherId: uuid('voucher_id')
      .notNull()
      .references(() => vouchers.id, { onDelete: 'restrict' }),
    type: savingTransactionType('type').notNull(),
    paise: bigint('paise', { mode: 'bigint' }).notNull(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    requestId: text('request_id'),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('saving_transactions_account_id_created_at_idx').on(table.accountId, table.createdAt),
    uniqueIndex('saving_transactions_account_request_unique')
      .on(table.accountId, table.requestId)
      .where(sql`request_id IS NOT NULL`),
  ],
);
