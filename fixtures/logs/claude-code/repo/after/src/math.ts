// Small math helpers written by a person.
export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) throw new RangeError('clamp of NaN');
  if (min > max) throw new RangeError('clamp with min greater than max');
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(start: number, end: number, amount: number): number {
  const t = clamp(amount, 0, 1);
  return start + (end - start) * t;
}

export function sum(values: number[]): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}
