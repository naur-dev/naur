// Small math helpers written by a person.
export function clamp(value: number, min: number, max: number): number {
  if (min > max) throw new RangeError("min cannot be greater than max");
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function sum(values: number[]): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}
