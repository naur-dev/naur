export function mean(values: number[]): number {
  if (values.length === 0) throw new RangeError("values cannot be empty");
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function median(values: number[]): number {
  if (values.length === 0) throw new RangeError("values cannot be empty");

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

export function standardDeviation(values: number[]): number {
  if (values.length === 0) throw new RangeError("values cannot be empty");

  const average = mean(values);
  const squaredDifferences = values.reduce(
    (total, value) => total + (value - average) ** 2,
    0,
  );
  return Math.sqrt(squaredDifferences / values.length);
}
