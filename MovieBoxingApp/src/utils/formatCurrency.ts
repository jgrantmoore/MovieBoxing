export const formatCurrency = (rev: number) => {
  if (rev >= 1000000000) return `$${(rev / 1000000000).toFixed(3)}B`;
  return `$${(rev / 1000000).toFixed(1)}M`;
};