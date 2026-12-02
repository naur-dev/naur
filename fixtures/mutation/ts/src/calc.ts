export function clamp(value: number, low: number, high: number): number {
  if (value < low) {
    return low;
  }
  if (value > high) {
    return high;
  }
  return value;
}

export function total(prices: number[]): number {
  let sum = 0;
  for (const price of prices) {
    sum = sum + price;
  }
  return sum;
}
