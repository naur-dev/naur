// Retrievability: the estimated chance (0..1) that the user can still recall how a region works
// (spec sections 4 and 9). This is the FSRS power forgetting curve with its default decay:
//   R(t, S) = (1 + 19/81 × t/S)^-0.5
// where t is days since the last review and S the card's stability in days; R(S, S) = 0.9.
// Phase 9 replaces card scheduling with ts-fsrs and checks this curve against it.

const DECAY = -0.5;
const FACTOR = 19 / 81;

/** Retrievability after exactly one stability interval. */
export const DESIRED_RETENTION_AT_STABILITY = 0.9;

/** R after `days` days for a card with `stability` days. 0 without stability; 1 in the future. */
export function retrievability(days: number, stability: number): number {
  if (!(stability > 0)) return 0;
  if (days <= 0) return 1;
  return (1 + (FACTOR * days) / stability) ** DECAY;
}

/** Days between two ISO 8601 times (b − a). */
export function daysBetween(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 86_400_000;
}
