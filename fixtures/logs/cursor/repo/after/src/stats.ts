export function mean(values: number[]): number {
  if (values.length === 0) {
    throw new RangeError("Cannot compute mean of empty list");
  }
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

export function median(values: number[]): number {
  if (values.length === 0) {
    throw new RangeError("Cannot compute median of empty list");
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function standardDeviation(values: number[]): number {
  if (values.length === 0) {
    throw new RangeError("Cannot compute standard deviation of empty list");
  }
  const avg = mean(values);
  let sumSquares = 0;
  for (const v of values) {
    const diff = v - avg;
    sumSquares += diff * diff;
  }
  return Math.sqrt(sumSquares / values.length);
}
