import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Button } from '../../../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../../../components/ui/card';
import { FormField } from '../../../../components/ui/form-field';
import { Input } from '../../../../components/ui/input';
import { Select } from '../../../../components/ui/select';
import { requireUser } from '../../../../lib/auth/require-user';
import { listBranches } from '../../../../lib/branches/service';
import {
  assertPermission,
  ForbiddenError,
  hasPermission,
  scopedBranches,
} from '../../../../lib/rbac/guards';
import { PERMISSIONS } from '../../../../lib/rbac/permissions';
import { listRuleStatuses, rulesSchema, saveRules, verifyRules } from '../../../../lib/rules/gate';

export const metadata: Metadata = { title: 'Financial rules' };

type PageProps = {
  searchParams: Promise<{ error?: string; saved?: string }>;
};

type BranchOption = { id: string; code: string; name: string };

function optionalNumber(value: FormDataEntryValue | null): number | undefined {
  const text = String(value ?? '').trim();
  return text === '' ? undefined : Number(text);
}

/** Invalid JSON is left as text so Zod reports it instead of the page crashing. */
function optionalJson(value: FormDataEntryValue | null): unknown {
  const text = String(value ?? '').trim();
  if (text === '') {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function jsonValue(value: unknown): string {
  return value === null || value === undefined ? '' : JSON.stringify(value);
}

function formatRate(bps: number | null): string {
  return bps === null ? 'Not set' : `${bps} bps`;
}

export default async function RulesPage({ searchParams }: PageProps) {
  // Viewing is allowed with either grant: a verifier-only accountant must be
  // able to reach the Verify action. Each mutation below keeps its own check.
  const user = await requireUser();
  const canConfigure = hasPermission(user, PERMISSIONS.RULES_CONFIGURE);
  const canVerify = hasPermission(user, PERMISSIONS.RULES_VERIFY);
  if (!canConfigure && !canVerify) {
    throw new ForbiddenError(
      `Missing permission: ${PERMISSIONS.RULES_CONFIGURE} or ${PERMISSIONS.RULES_VERIFY}`,
    );
  }

  const scope = scopedBranches(user);
  let branches: BranchOption[] = [];
  try {
    branches = (await listBranches(user.id)).map(({ id, code, name }) => ({ id, code, name }));
  } catch (error) {
    // Branch names are display-only here; a rules grant alone allows viewing.
    if (!(error instanceof ForbiddenError)) {
      throw error;
    }
  }
  if (branches.length === 0 && !scope.includes('*')) {
    // A verifier without branch.view still sees the branches assigned to it.
    branches = scope.map((id) => ({ id, code: id, name: '' }));
  }

  const [statuses, params] = await Promise.all([
    listRuleStatuses(branches.map((branch) => branch.id)),
    searchParams,
  ]);
  const total = statuses.length;
  const verified = statuses.filter((status) => status.verified).length;
  const message =
    params.error === 'invalid'
      ? 'Check the rates and charges. Basis points must be whole numbers from 0 to 10000; jsonb amounts must be digit strings, for example [{"tenorMonths":"12","rateBps":"650"}].'
      : params.error === 'save'
        ? 'The rules could not be saved. Choose one of your branches and check the values.'
        : params.error === 'verify'
          ? 'The rules could not be verified. Save a configuration first and check your permission.'
          : params.saved === '1'
            ? 'Rules saved. Money movement is disabled until you verify them.'
            : undefined;

  async function saveAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.RULES_CONFIGURE);
    const parsed = rulesSchema.safeParse({
      branchId: formData.get('branchId'),
      savingsRateBps: optionalNumber(formData.get('savingsRateBps')),
      fdRatesBps: optionalJson(formData.get('fdRatesBps')),
      rdRateBps: optionalNumber(formData.get('rdRateBps')),
      penaltyBps: optionalNumber(formData.get('penaltyBps')),
      chargeSchedule: optionalJson(formData.get('chargeSchedule')),
      emiMethod: String(formData.get('emiMethod') ?? '') || undefined,
    });
    if (!parsed.success) {
      redirect('/settings/rules?error=invalid');
    }
    try {
      await saveRules(parsed.data, actor.id);
    } catch {
      redirect('/settings/rules?error=save');
    }
    revalidatePath('/settings/rules');
    redirect('/settings/rules?saved=1');
  }

  async function verifyAction(formData: FormData) {
    'use server';
    const actor = await assertPermission(PERMISSIONS.RULES_VERIFY);
    const branchId = String(formData.get('branchId') ?? '').trim();
    if (branchId === '') {
      redirect('/settings/rules?error=verify');
    }
    try {
      await verifyRules(actor.id, branchId);
    } catch {
      redirect('/settings/rules?error=verify');
    }
    revalidatePath('/settings/rules');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Financial rules</h1>
        <p className="mt-1 text-sm text-slate-600">
          Configure rates and charges, then verify them before any money can move. There are no
          default rates.
        </p>
      </div>

      <p
        role="status"
        className={`rounded-md border p-4 text-sm font-medium ${
          verified > 0
            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
            : 'border-amber-300 bg-amber-50 text-amber-900'
        }`}
      >
        {verified > 0
          ? `Rules verified for ${verified} of ${total} branch${total === 1 ? '' : 'es'}. Money movement is enabled only for those branches; saving rules disables it again.`
          : 'Money movement is disabled until the financial rules are configured and verified.'}
      </p>

      {message ? (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {message}
        </p>
      ) : null}

      {branches.map((branch, index) => {
        const status = statuses[index]!;
        const config = status.config;
        return (
          <Card key={branch.id} data-testid={`rules-branch-${branch.code}`}>
            <CardTitle>{branch.name ? `${branch.code} — ${branch.name}` : branch.code}</CardTitle>
            <CardDescription>
              {config
                ? status.verified
                  ? `Verified ${config.verifiedAt?.toLocaleString() ?? ''}.`
                  : 'Saved but not verified.'
                : 'No rules have been saved yet.'}
            </CardDescription>

            {config ? (
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="font-medium text-slate-800">EMI method</dt>
                  <dd className="text-slate-700">{config.emiMethod ?? 'Not set'}</dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-800">Savings rate</dt>
                  <dd className="text-slate-700">{formatRate(config.savingsRateBps)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-800">Recurring deposit rate</dt>
                  <dd className="text-slate-700">{formatRate(config.rdRateBps)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-800">Penalty rate</dt>
                  <dd className="text-slate-700">{formatRate(config.penaltyBps)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-800">Fixed deposit rates</dt>
                  <dd className="font-mono text-xs text-slate-700">
                    {jsonValue(config.fdRatesBps) || 'Not set'}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-800">Charge schedule</dt>
                  <dd className="font-mono text-xs text-slate-700">
                    {jsonValue(config.chargeSchedule) || 'Not set'}
                  </dd>
                </div>
              </dl>
            ) : null}

            {canVerify ? (
              <form action={verifyAction} className="mt-4">
                <input type="hidden" name="branchId" value={branch.id} />
                <Button type="submit" disabled={!config} className="text-base">
                  Verify {branch.code} rules
                </Button>
              </form>
            ) : null}

            {canConfigure ? (
              <form action={saveAction} className="mt-4 grid gap-4 sm:grid-cols-2">
                <input type="hidden" name="branchId" value={branch.id} />
                <FormField id={`rules-${branch.id}-emi`} label="EMI method">
                  <Select
                    id={`rules-${branch.id}-emi`}
                    name="emiMethod"
                    defaultValue={config?.emiMethod ?? ''}
                  >
                    <option value="">Not set</option>
                    <option value="reducing">Reducing balance</option>
                    <option value="flat">Flat</option>
                  </Select>
                </FormField>
                <FormField
                  id={`rules-${branch.id}-savings`}
                  label="Savings rate (bps)"
                  hint="0 to 10000"
                >
                  <Input
                    id={`rules-${branch.id}-savings`}
                    name="savingsRateBps"
                    type="number"
                    min={0}
                    max={10000}
                    step={1}
                    inputMode="numeric"
                    defaultValue={config?.savingsRateBps ?? ''}
                  />
                </FormField>
                <FormField
                  id={`rules-${branch.id}-rd`}
                  label="Recurring deposit rate (bps)"
                  hint="0 to 10000"
                >
                  <Input
                    id={`rules-${branch.id}-rd`}
                    name="rdRateBps"
                    type="number"
                    min={0}
                    max={10000}
                    step={1}
                    inputMode="numeric"
                    defaultValue={config?.rdRateBps ?? ''}
                  />
                </FormField>
                <FormField
                  id={`rules-${branch.id}-penalty`}
                  label="Penalty rate (bps)"
                  hint="0 to 10000"
                >
                  <Input
                    id={`rules-${branch.id}-penalty`}
                    name="penaltyBps"
                    type="number"
                    min={0}
                    max={10000}
                    step={1}
                    inputMode="numeric"
                    defaultValue={config?.penaltyBps ?? ''}
                  />
                </FormField>
                <div className="sm:col-span-2">
                  <FormField
                    id={`rules-${branch.id}-fd`}
                    label="Fixed deposit rates (JSON)"
                    hint='For example: [{"tenorMonths":"12","rateBps":"650"}]'
                  >
                    <textarea
                      id={`rules-${branch.id}-fd`}
                      name="fdRatesBps"
                      rows={3}
                      aria-describedby={`rules-${branch.id}-fd-hint`}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                      defaultValue={jsonValue(config?.fdRatesBps)}
                    />
                  </FormField>
                </div>
                <div className="sm:col-span-2">
                  <FormField
                    id={`rules-${branch.id}-charges`}
                    label="Charge schedule (JSON)"
                    hint='For example: [{"code":"LATE_FEE","paise":"500"}]'
                  >
                    <textarea
                      id={`rules-${branch.id}-charges`}
                      name="chargeSchedule"
                      rows={3}
                      aria-describedby={`rules-${branch.id}-charges-hint`}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                      defaultValue={jsonValue(config?.chargeSchedule)}
                    />
                  </FormField>
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit">Save {branch.code} rules</Button>
                </div>
              </form>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}
