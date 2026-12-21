/** A count as omp writes it: `950`, `12K`, `1.5M`. */
export function compact(n: number): string {
   if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
   if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
   return String(n);
}
