import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sign in' };

/** Native form controls; shared UI primitives land with the app shell in Task 6. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="mb-2 text-2xl font-semibold text-slate-900">Sign in</h1>
        <p className="mb-6 text-sm text-slate-600">
          Hasiru Shanti Cooperative Society staff access.
        </p>

        <form action="/api/auth/login" method="post" className="space-y-5">
          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium text-slate-700">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              required
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900"
            />
          </div>
          <div>
            <label htmlFor="password" className="mb-1 block text-sm font-medium text-slate-700">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900"
            />
          </div>
          {error === 'invalid' && (
            <p role="alert" className="text-sm text-red-700">
              Invalid email or password.
            </p>
          )}
          {error === 'locked' && (
            <p role="alert" className="text-sm text-red-700">
              Too many failed sign-in attempts. Wait 15 minutes and try again.
            </p>
          )}
          <button
            type="submit"
            className="w-full rounded-md bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800"
          >
            Sign in
          </button>
        </form>

        <p className="mt-6 text-sm text-slate-600">
          Step away from your desk? Use the lock screen after signing in.
        </p>
      </div>
    </main>
  );
}
