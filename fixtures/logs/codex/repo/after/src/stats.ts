export function mean(values: number[]): number {
  if (values.length === 0) throw new RangeError('Cannot calculate the mean of an empty list.');

  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

export function median(values: number[]): number {
  if (values.length === 0) throw new RangeError('Cannot calculate the median of an empty list.');

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return (sorted[middle - 1] + sorted[middle]) / 2;
  return sorted[middle];
}

// Calculates the population standard deviation.
export function standardDeviation(values: number[]): number {
  const average = mean(values);
  let squaredDifferences = 0;
  for (const value of values) squaredDifferences += (value - average) ** 2;
  return Math.sqrt(squaredDifferences / values.length);
}
