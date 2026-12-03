// Retrievability: the estimated chance (0..1) that the user can still recall how a region works
// (spec sections 4 and 9). This is the FSRS-6 power forgetting curve with ts-fsrs's default
// parameters (section 11):
//   R(t, S) = (1 + f × t/S)^-d,  d = w[20],  f = 0.9^(-1/d) − 1
// where t is days since the last review and S the card's stability in days; R(S, S) = 0.9.
// ts-fsrs counts whole days; naur keeps the exact time, so R falls smoothly through the day.
import { default_w } from 'ts-fsrs';

const DECAY = default_w[20] as number;
const FACTOR = 0.9 ** (-1 / DECAY) - 1;

/** The forgetting curve naur uses, recorded with coverage snapshots. */
export const FORGETTING_CURVE = 'fsrs-6';

/** Retrievability after exactly one stability interval. */
export const DESIRED_RETENTION_AT_STABILITY = 0.9;

/** R after `days` days for a card with `stability` days. 0 without stability; 1 in the future. */
export function retrievability(days: number, stability: number): number {
  if (!(stability > 0)) return 0;
  if (days <= 0) return 1;
  return (1 + (FACTOR * days) / stability) ** -DECAY;
}

/** Days `t` after which a card with `stability` days has retrievability `r` (inverse of R). */
export function daysUntil(r: number, stability: number): number {
  if (r >= 1) return 0;
  return (stability * (r ** (-1 / DECAY) - 1)) / FACTOR;
}

/** Days between two ISO 8601 times (b − a). */
export function daysBetween(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 86_400_000;
}
