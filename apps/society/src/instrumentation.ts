/**
 * Next.js calls `register` once per server instance, in every runtime.
 * Only the Node.js runtime gets an embedded database, and only when no real
 * DATABASE_URL is configured and NODE_ENV is not production.
 */
export async function register(): Promise<void> {
  if (
    process.env.NEXT_RUNTIME === 'edge' ||
    process.env.DATABASE_URL ||
    process.env.NODE_ENV === 'production'
  ) {
    return;
  }

  const { initDevDatabase } = await import('./db/dev');
  await initDevDatabase();
}
