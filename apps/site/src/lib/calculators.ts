/** Estimates only. These helpers never represent an approval or an offer. */
export function emi(principal: number, annualRate: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0;
  const monthlyRate = annualRate / 12 / 100;
  if (monthlyRate === 0) return principal / months;
  const factor = Math.pow(1 + monthlyRate, months);
  return (principal * monthlyRate * factor) / (factor - 1);
}

export function fdMaturity(principal: number, rate: number, years: number): number {
  if (principal <= 0 || years <= 0) return 0;
  return Math.round(principal * (1 + (rate * years) / 100) * 100) / 100;
}
