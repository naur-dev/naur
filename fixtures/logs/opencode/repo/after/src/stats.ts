export function mean(values: number[]): number {
  if (values.length === 0) throw new RangeError("values must not be empty");
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

export function median(values: number[]): number {
  if (values.length === 0) throw new RangeError("values must not be empty");
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return sorted[middle];
}

export function standardDeviation(values: number[]): number {
  if (values.length === 0) throw new RangeError("values must not be empty");
  const average = mean(values);
  let squared = 0;
  for (const value of values) {
    const diff = value - average;
    squared += diff * diff;
  }
  return Math.sqrt(squared / values.length);
}
