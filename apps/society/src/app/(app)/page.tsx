import type { Metadata } from 'next';
import { Card, CardDescription, CardTitle } from '../../components/ui/card';

export const metadata: Metadata = { title: 'Dashboard' };

/** Placeholder dashboard; Task 15 replaces it with live counts and rule state. */
export default function HomePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-600">
          Today at a glance for your cooperative society.
        </p>
      </div>

      <Card>
        <CardTitle>Rules not verified</CardTitle>
        <CardDescription>
          Money movement stays disabled until the financial rules are configured and verified. This
          notice is temporary until the verification gate lands.
        </CardDescription>
      </Card>
    </div>
  );
}
