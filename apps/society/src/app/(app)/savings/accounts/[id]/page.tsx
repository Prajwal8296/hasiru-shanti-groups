import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Card, CardDescription, CardTitle } from '../../../../../components/ui/card';
import { FormField } from '../../../../../components/ui/form-field';
import { Input } from '../../../../../components/ui/input';
import { SubmitButton } from '../../../../../components/ui/submit-button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../../../components/ui/table';
import { getMember } from '../../../../../lib/members/service';
import { displayToPaise, formatPaise } from '../../../../../lib/money';
import { assertPermission, hasPermission } from '../../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../../lib/rbac/permissions';
import {
  classifyPostFailure,
  classifyReverseFailure,
  savingsFailureUrl,
} from '../../../../../lib/savings/errors';
import {
  SAVINGS_TRANSACTIONS_PER_PAGE,
  deposit,
  getAccount,
  listTransactionReversals,
  listTransactions,
  reverseSavingTransaction,
  savingTransactionSchema,
  withdraw,
} from '../../../../../lib/savings/service';

export const metadata: Metadata = { title: 'Savings account details' };

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    error?: string | string[];
    posted?: string | string[];
    reversed?: string | string[];
    amount?: string | string[];
    memo?: string | string[];
    available?: string | string[];
    requested?: string | string[];
    from?: string | string[];
    page?: string | string[];
  }>;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function rupees(paise: bigint): string {
  return `₹${formatPaise(paise)}`;
}

function typeLabel(type: string): string {
  return type.slice(0, 1).toUpperCase() + type.slice(1);
}

/**
 * Module-scope helpers for the posting actions. Inline server actions may only
 * close over serializable values: a local function captured by the closure
 * fails at render time ("Functions cannot be passed directly to Client
 * Components"), which unit SSR tests cannot catch.
 */
function parsePost(formData: FormData, accountId: string) {
  const amount = formData.get('amount');
  const memo = formData.get('memo');
  const requestId = formData.get('requestId');
  let paise: bigint;
  try {
    paise = displayToPaise(typeof amount === 'string' ? amount : '');
  } catch {
    return null;
  }
  return savingTransactionSchema.safeParse({
    accountId,
    paise,
    memo: typeof memo === 'string' && memo.trim() ? memo.trim() : undefined,
    requestId: typeof requestId === 'string' && requestId ? requestId : undefined,
  });
}

async function postMoney(
  kind: 'deposit' | 'withdrawal',
  formData: FormData,
  accountId: string,
  detailPath: string,
) {
  const actor = await assertPermission(PERMISSIONS.SAVINGS_TRANSACT);
  // Keep the raw strings before parsing so a rejected request can re-render
  // the form with exactly what the user typed.
  const amount = typeof formData.get('amount') === 'string' ? (formData.get('amount') as string) : '';
  const memo = typeof formData.get('memo') === 'string' ? (formData.get('memo') as string) : '';
  const parsed = parsePost(formData, accountId);
  if (!parsed || !parsed.success) {
    redirect(savingsFailureUrl(detailPath, 'amount', { amount, memo }));
  }
  try {
    if (kind === 'deposit') {
      await deposit(parsed.data, actor.id);
    } else {
      await withdraw(parsed.data, actor.id);
    }
  } catch (caught) {
    const failure = classifyPostFailure(caught);
    redirect(
      savingsFailureUrl(
        detailPath,
        failure.code,
        { amount, memo },
        failure.code === 'insufficient'
          ? { availablePaise: failure.availablePaise, requestedPaise: failure.requestedPaise }
          : undefined,
      ),
    );
  }
  revalidatePath(detailPath);
  revalidatePath('/savings/accounts');
  redirect(`${detailPath}?posted=${kind}`);
}

export default async function SavingsAccountDetailPage({ params, searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.SAVINGS_VIEW);
  const { id } = await params;
  const account = await getAccount(id, user.id);
  const query = await searchParams;
  const requestedPage = Number.parseInt(first(query.page) ?? '1', 10);
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const [member, transactionPage, reversals] = await Promise.all([
    getMember(account.memberId, user.id, PERMISSIONS.SAVINGS_VIEW),
    listTransactions(account.id, user.id, page),
    listTransactionReversals(account.id, user.id),
  ]);
  const totalPages = Math.max(
    1,
    Math.ceil(transactionPage.total / SAVINGS_TRANSACTIONS_PER_PAGE),
  );
  const error = first(query.error);
  const posted = first(query.posted);
  const reversed = first(query.reversed);
  // Cap once so the preserved form values match the redirect and cannot bloat
  // the rendered page.
  const amountValue = (first(query.amount) ?? '').slice(0, 50);
  const memoValue = (first(query.memo) ?? '').slice(0, 500);
  const canTransact = hasPermission(user, PERMISSIONS.SAVINGS_TRANSACT);
  const canReverse = hasPermission(user, PERMISSIONS.SAVINGS_REVERSE);
  // Captured as plain strings so the Server Actions stay serializable and can
  // refuse a transaction id that is not part of this account.
  const transactionIds = transactionPage.rows
    .filter((row) => row.type !== 'reversal')
    .map((row) => row.id);
  const detailPath = `/savings/accounts/${account.id}`;
  const accountId = account.id;
  // One posting token per rendered form. A retry (double click or browser
  // resubmit) replays the first movement instead of posting the same cash again.
  const depositRequestId = randomUUID();
  const withdrawRequestId = randomUUID();

  async function depositAction(formData: FormData) {
    'use server';
    await postMoney('deposit', formData, accountId, detailPath);
  }

  async function withdrawAction(formData: FormData) {
    'use server';
    await postMoney('withdrawal', formData, accountId, detailPath);
  }

  async function reverseAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.SAVINGS_REVERSE);
    const transactionId = formData.get('transactionId');
    const reason = formData.get('reason');
    if (typeof transactionId !== 'string' || !transactionIds.includes(transactionId)) {
      redirect(`${detailPath}?error=reverse`);
    }
    try {
      await reverseSavingTransaction(transactionId, typeof reason === 'string' ? reason : '', actor.id);
    } catch (caught) {
      const code = classifyReverseFailure(caught);
      const path = savingsFailureUrl(detailPath, code, {});
      // The same `forbidden` code is shared with posting, so mark the reverse
      // context to choose the right message.
      redirect(code === 'forbidden' ? `${path}&from=reverse` : path);
    }
    revalidatePath(detailPath);
    redirect(`${detailPath}?reversed=1`);
  }

  const availableParam = first(query.available);
  const requestedParam = first(query.requested);
  const fromReverse = first(query.from) === 'reverse';
  const postGenericMessage =
    'The transaction was not posted. Please try again or contact the accountant.';

  function isPaise(value: string | undefined): value is string {
    return value !== undefined && /^\d+$/.test(value);
  }

  let errorMessage: string | undefined;
  if (error === 'insufficient') {
    errorMessage =
      isPaise(availableParam) && isPaise(requestedParam)
        ? `Insufficient balance. Available ₹${formatPaise(BigInt(availableParam))}; you tried ₹${formatPaise(BigInt(requestedParam))}.`
        : postGenericMessage;
  } else if (error === 'closed') {
    errorMessage = 'This account is closed; no money can move.';
  } else if (error === 'rules') {
    errorMessage =
      'Financial rules for this branch are not verified. Ask the accountant to verify them.';
  } else if (error === 'forbidden') {
    errorMessage = fromReverse
      ? 'You no longer have permission to reverse in this branch.'
      : 'You no longer have permission to post in this branch.';
  } else if (error === 'amount') {
    errorMessage = 'Enter an amount in rupees with at most two decimal places.';
  } else if (error === 'post') {
    errorMessage = postGenericMessage;
  } else if (error === 'already') {
    errorMessage = 'This transaction has already been reversed.';
  } else if (error === 'reversal') {
    errorMessage = 'A correction row cannot be reversed.';
  } else if (error === 'reason') {
    errorMessage = 'Enter a reason (up to 500 characters) before reversing.';
  } else if (error === 'reverse') {
    errorMessage = 'The transaction could not be reversed.';
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Savings account {account.accountNo}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {member.memberNo} — {member.name}. Balances are stored as integer paise and shown in rupees.
        </p>
      </div>

      {errorMessage ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {errorMessage}
        </p>
      ) : null}
      {posted ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          {posted === 'withdrawal' ? 'Withdrawal posted.' : 'Deposit posted.'}
        </p>
      ) : null}
      {reversed ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          Transaction reversed. The original record was kept and a correction was appended.
        </p>
      ) : null}

      <Card>
        <CardTitle>Account balance</CardTitle>
        <CardDescription>Current balance after all posted movements and reversals.</CardDescription>
        <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <div className="border-b border-slate-100 pb-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Balance</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
              {rupees(account.balancePaise)}
            </dd>
          </div>
          <div className="border-b border-slate-100 pb-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Status</dt>
            <dd className="mt-1 text-sm text-slate-900">{account.status}</dd>
          </div>
          <div className="border-b border-slate-100 pb-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Opened on</dt>
            <dd className="mt-1 text-sm text-slate-900">{account.openedOn}</dd>
          </div>
          <div className="border-b border-slate-100 pb-3">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">Account no.</dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">{account.accountNo}</dd>
          </div>
        </dl>
      </Card>

      {canTransact && account.status === 'active' ? (
        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardTitle>Deposit</CardTitle>
            <CardDescription>Post cash into this account.</CardDescription>
            <form action={depositAction} className="mt-4 grid gap-4">
              <input type="hidden" name="requestId" value={depositRequestId} />
              <FormField id="deposit-amount" label="Amount (₹)" required hint="Rupees with at most two decimals.">
                <Input
                  id="deposit-amount"
                  name="amount"
                  type="text"
                  inputMode="decimal"
                  required
                  maxLength={12}
                  pattern="\d+(\.\d{1,2})?"
                  placeholder="0.00"
                  defaultValue={amountValue}
                  aria-describedby="deposit-amount-hint"
                />
              </FormField>
              <FormField id="deposit-memo" label="Memo">
                <Input
                  id="deposit-memo"
                  name="memo"
                  type="text"
                  maxLength={500}
                  autoComplete="off"
                  defaultValue={memoValue}
                />
              </FormField>
              <div>
                <SubmitButton>Post deposit</SubmitButton>
              </div>
            </form>
          </Card>
          <Card>
            <CardTitle>Withdraw</CardTitle>
            <CardDescription>Post cash out of this account, up to its balance.</CardDescription>
            <form action={withdrawAction} className="mt-4 grid gap-4">
              <input type="hidden" name="requestId" value={withdrawRequestId} />
              <FormField id="withdraw-amount" label="Amount (₹)" required hint="Rupees with at most two decimals.">
                <Input
                  id="withdraw-amount"
                  name="amount"
                  type="text"
                  inputMode="decimal"
                  required
                  maxLength={12}
                  pattern="\d+(\.\d{1,2})?"
                  placeholder="0.00"
                  defaultValue={amountValue}
                  aria-describedby="withdraw-amount-hint"
                />
              </FormField>
              <FormField id="withdraw-memo" label="Memo">
                <Input
                  id="withdraw-memo"
                  name="memo"
                  type="text"
                  maxLength={500}
                  autoComplete="off"
                  defaultValue={memoValue}
                />
              </FormField>
              <div>
                <SubmitButton>Post withdrawal</SubmitButton>
              </div>
            </form>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardTitle>Transactions</CardTitle>
        <CardDescription>
          {transactionPage.rows.length === 0
            ? 'No money has moved on this account yet.'
            : `${transactionPage.rows.length} posted row${transactionPage.rows.length === 1 ? '' : 's'}. Corrections are appended, never edited.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption={`Transactions for savings account ${account.accountNo}`}>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Date</TableHeaderCell>
                <TableHeaderCell>Type</TableHeaderCell>
                <TableHeaderCell>Amount</TableHeaderCell>
                <TableHeaderCell>Voucher</TableHeaderCell>
                <TableHeaderCell>Action</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {transactionPage.rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5}>No transactions recorded.</TableCell>
                </TableRow>
              ) : (
                transactionPage.rows.map((row) => {
                  const correctionOf = reversals[row.voucherId];
                  const alreadyReversed = Boolean(correctionOf);
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {row.createdAt.toISOString().slice(0, 16).replace('T', ' ')}
                      </TableCell>
                      <TableCell>{typeLabel(row.type)}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">{rupees(row.paise)}</TableCell>
                      <TableCell className="font-mono text-xs" title={row.voucherId}>
                        {row.voucherId.slice(0, 8)}
                      </TableCell>
                      <TableCell>
                        {row.type === 'reversal' ? (
                          <span className="text-slate-600">Correction</span>
                        ) : alreadyReversed ? (
                          <span className="text-slate-600">Reversed</span>
                        ) : canReverse ? (
                          <form action={reverseAction} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name="transactionId" value={row.id} />
                            <FormField id={`reason-${row.id}`} label="Reason" className="min-w-40">
                              <Input
                                id={`reason-${row.id}`}
                                name="reason"
                                type="text"
                                required
                                maxLength={500}
                                autoComplete="off"
                                placeholder="Why reverse?"
                              />
                            </FormField>
                            <SubmitButton variant="secondary" size="sm" pendingLabel="Reversing…">
                              Reverse
                            </SubmitButton>
                          </form>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
        <nav
          className="mt-4 flex items-center justify-between gap-3 text-sm text-slate-600"
          aria-label="Transaction pages"
        >
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-4">
            {page > 1 ? (
              <Link
                href={`${detailPath}?page=${page - 1}`}
                className="text-brand-700 underline underline-offset-2"
              >
                Previous
              </Link>
            ) : (
              <span className="text-slate-400">Previous</span>
            )}
            {page < totalPages ? (
              <Link
                href={`${detailPath}?page=${page + 1}`}
                className="text-brand-700 underline underline-offset-2"
              >
                Next
              </Link>
            ) : (
              <span className="text-slate-400">Next</span>
            )}
          </div>
        </nav>
      </Card>

      <Link href="/savings/accounts" className="text-sm text-brand-700 underline underline-offset-2">
        Back to savings accounts
      </Link>
    </div>
  );
}
