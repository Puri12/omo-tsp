/** A count as omp writes it: `950`, `12K`, `1.5M`. */
export function compact(n: number): string {
   if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
   if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
   return String(n);
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** A local date and time to the minute: `2026-12-21 15:05`, or `2026-12-21 3:05 PM` on a 12-hour clock (Tern's `hour12`). */
export function localTime(ms: number, hour12 = false): string {
   const d = new Date(ms);
   const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
   const hours = d.getHours();
   if (!hour12) return `${day} ${pad(hours)}:${pad(d.getMinutes())}`;
   return `${day} ${hours % 12 || 12}:${pad(d.getMinutes())} ${hours < 12 ? 'AM' : 'PM'}`;
}
