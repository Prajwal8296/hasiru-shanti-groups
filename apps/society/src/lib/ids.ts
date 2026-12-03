/** Format a branch-scoped member sequence as a six-digit member number. */
export function formatMemberNo(branchCode: string, sequence: number): string {
  return `${branchCode}-${String(sequence).padStart(6, '0')}`;
}

/** Format a branch-scoped savings account sequence as KA-SB-000007. */
export function formatAccountNo(branchCode: string, sequence: number): string {
  return `${branchCode}-SB-${String(sequence).padStart(6, '0')}`;
}
