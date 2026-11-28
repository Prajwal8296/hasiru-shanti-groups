/** Format a branch-scoped member sequence as a six-digit member number. */
export function formatMemberNo(branchCode: string, sequence: number): string {
  return `${branchCode}-${String(sequence).padStart(6, '0')}`;
}
