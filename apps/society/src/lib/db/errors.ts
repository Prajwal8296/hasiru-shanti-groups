/** Drizzle wraps driver errors; a unique violation lives on `code` or a cause. */
export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const violation = error as { code?: unknown; cause?: unknown };
  return (
    violation.code === '23505' ||
    (violation.cause !== undefined && isUniqueViolation(violation.cause))
  );
}

/** Identify which unique index a driver error violated, if it reports one. */
export function uniqueViolationConstraint(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const violation = error as { constraint?: unknown; cause?: unknown };
  if (typeof violation.constraint === 'string') {
    return violation.constraint;
  }
  return uniqueViolationConstraint(violation.cause);
}
