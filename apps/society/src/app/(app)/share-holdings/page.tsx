import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../components/ui/card';
import { FormField } from '../../../components/ui/form-field';
import { Input } from '../../../components/ui/input';
import { Select } from '../../../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../components/ui/table';
import {
  InsufficientSharesError,
  listShareHoldings,
  listShareTransfers,
  recordShareHolding,
  recordShareTransfer,
  shareHoldingSchema,
  shareTransferSchema,
} from '../../../lib/holdings/service';
import { listMembers } from '../../../lib/members/service';
import { displayToPaise, formatPaise } from '../../../lib/money';
import { assertPermission, hasPermission } from '../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../lib/rbac/permissions';

export const metadata: Metadata = { title: 'Share holdings' };

type PageProps = {
  searchParams: Promise<{ created?: string | string[]; error?: string | string[] }>;
};

function text(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** Return an invalid string on bad input so the Zod schema reports the error. */
function paise(formData: FormData, key: string): string {
  const value = formData.get(key);
  if (typeof value !== 'string') {
    return '';
  }
  try {
    return displayToPaise(value).toString();
  } catch {
    return '';
  }
}

export default async function ShareHoldingsPage({ searchParams }: PageProps) {
  const user = await assertPermission(PERMISSIONS.MEMBER_VIEW);
  const [holdings, transfers, members] = await Promise.all([
    listShareHoldings(user.id),
    listShareTransfers(user.id),
    listMembers({ page: 1 }, user.id),
  ]);
  const { created, error } = await searchParams;
  const canCreate = hasPermission(user, PERMISSIONS.MEMBER_CREATE);
  const memberNames = new Map(members.rows.map((member) => [member.id, `${member.memberNo} — ${member.name}`]));

  async function holdingAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.MEMBER_CREATE);
    const parsed = shareHoldingSchema.safeParse({
      memberId: formData.get('memberId'),
      shares: Number(formData.get('shares')),
      faceValuePaise: paise(formData, 'faceValue'),
    });
    if (!parsed.success) {
      redirect('/share-holdings?error=invalid');
    }
    try {
      await recordShareHolding(parsed.data, actor.id);
    } catch {
      redirect('/share-holdings?error=create');
    }
    revalidatePath('/share-holdings');
    redirect('/share-holdings?created=holding');
  }

  async function transferAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.MEMBER_CREATE);
    const parsed = shareTransferSchema.safeParse({
      fromMemberId: formData.get('fromMemberId'),
      toMemberId: formData.get('toMemberId'),
      shares: Number(formData.get('shares')),
      reason: text(formData, 'reason'),
    });
    if (!parsed.success) {
      redirect('/share-holdings?error=invalid-transfer');
    }
    try {
      await recordShareTransfer(parsed.data, actor.id);
    } catch (error) {
      if (error instanceof InsufficientSharesError) {
        redirect('/share-holdings?error=shares');
      }
      redirect('/share-holdings?error=create-transfer');
    }
    revalidatePath('/share-holdings');
    redirect('/share-holdings?created=transfer');
  }

  const message =
    created === 'holding'
      ? 'Share holding recorded.'
      : created === 'transfer'
        ? 'Share transfer recorded.'
        : undefined;
  const errorMessage =
    error === 'invalid'
      ? 'Check the member, share count and amounts (rupees with at most two decimals).'
      : error === 'invalid-transfer'
        ? 'Choose two different members and a positive share count.'
        : error === 'create'
          ? 'The share holding could not be recorded.'
          : error === 'shares'
            ? 'That member does not hold enough shares for this transfer.'
            : error === 'create-transfer'
              ? 'The share transfer could not be recorded.'
              : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Share holdings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Share allotments and member-to-member transfers. Records are append-only.
        </p>
      </div>

      {message ? (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">
          {message}
        </p>
      ) : null}
      {errorMessage ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {errorMessage}
        </p>
      ) : null}

      {canCreate ? (
        <>
          <Card>
            <CardTitle>Record a share holding</CardTitle>
            <CardDescription>
              Enter the face value per share; the total amount is computed as shares × face value and stored as integer paise.
            </CardDescription>
            <form action={holdingAction} className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField id="holding-member" label="Member" required>
                <Select id="holding-member" name="memberId" required defaultValue="" disabled={members.rows.length === 0}>
                  <option value="" disabled>Select a member</option>
                  {members.rows.map((member) => (
                    <option key={member.id} value={member.id}>{memberNames.get(member.id)}</option>
                  ))}
                </Select>
              </FormField>
              <FormField id="holding-shares" label="Shares" required>
                <Input id="holding-shares" name="shares" type="number" min="1" step="1" required />
              </FormField>
              <FormField id="holding-face-value" label="Face value per share (₹)" required>
                <Input id="holding-face-value" name="faceValue" inputMode="decimal" placeholder="10.00" required />
              </FormField>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={members.rows.length === 0}>Record holding</Button>
              </div>
            </form>
          </Card>

          <Card>
            <CardTitle>Record a share transfer</CardTitle>
            <CardDescription>Both members must belong to the same branch.</CardDescription>
            <form action={transferAction} className="mt-4 grid gap-4 sm:grid-cols-2">
              <FormField id="transfer-from" label="From member" required>
                <Select id="transfer-from" name="fromMemberId" required defaultValue="" disabled={members.rows.length === 0}>
                  <option value="" disabled>Select a member</option>
                  {members.rows.map((member) => (
                    <option key={member.id} value={member.id}>{memberNames.get(member.id)}</option>
                  ))}
                </Select>
              </FormField>
              <FormField id="transfer-to" label="To member" required>
                <Select id="transfer-to" name="toMemberId" required defaultValue="" disabled={members.rows.length === 0}>
                  <option value="" disabled>Select a member</option>
                  {members.rows.map((member) => (
                    <option key={member.id} value={member.id}>{memberNames.get(member.id)}</option>
                  ))}
                </Select>
              </FormField>
              <FormField id="transfer-shares" label="Shares" required>
                <Input id="transfer-shares" name="shares" type="number" min="1" step="1" required />
              </FormField>
              <FormField id="transfer-reason" label="Reason" hint="Optional">
                <Input id="transfer-reason" name="reason" maxLength={500} />
              </FormField>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={members.rows.length === 0}>Record transfer</Button>
              </div>
            </form>
          </Card>
        </>
      ) : null}

      <Card>
        <CardTitle>Holdings</CardTitle>
        <CardDescription>
          {holdings.length === 0 ? 'No share holdings are available in your branches.' : `${holdings.length} holding(s) shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Share holdings by member">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Member</TableHeaderCell>
                <TableHeaderCell>Shares</TableHeaderCell>
                <TableHeaderCell>Face value</TableHeaderCell>
                <TableHeaderCell>Amount</TableHeaderCell>
                <TableHeaderCell>Recorded</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {holdings.length === 0 ? (
                <TableRow><TableCell colSpan={5}>No holdings recorded.</TableCell></TableRow>
              ) : (
                holdings.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{memberNames.get(row.memberId) ?? row.memberId}</TableCell>
                    <TableCell>{row.shares}</TableCell>
                    <TableCell>₹{formatPaise(row.faceValuePaise)}</TableCell>
                    <TableCell>₹{formatPaise(row.amountPaise)}</TableCell>
                    <TableCell>{row.createdAt.toISOString().slice(0, 10)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      <Card>
        <CardTitle>Transfers</CardTitle>
        <CardDescription>
          {transfers.length === 0 ? 'No share transfers are available in your branches.' : `${transfers.length} transfer(s) shown.`}
        </CardDescription>
        <div className="mt-4">
          <Table caption="Share transfers between members">
            <TableHead>
              <TableRow>
                <TableHeaderCell>From</TableHeaderCell>
                <TableHeaderCell>To</TableHeaderCell>
                <TableHeaderCell>Shares</TableHeaderCell>
                <TableHeaderCell>Reason</TableHeaderCell>
                <TableHeaderCell>Recorded</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {transfers.length === 0 ? (
                <TableRow><TableCell colSpan={5}>No transfers recorded.</TableCell></TableRow>
              ) : (
                transfers.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{memberNames.get(row.fromMemberId) ?? row.fromMemberId}</TableCell>
                    <TableCell>{memberNames.get(row.toMemberId) ?? row.toMemberId}</TableCell>
                    <TableCell>{row.shares}</TableCell>
                    <TableCell>{row.reason ?? '—'}</TableCell>
                    <TableCell>{row.createdAt.toISOString().slice(0, 10)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
