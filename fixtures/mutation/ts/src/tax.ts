export function addTax(amount: number, rate: number): number {
  if (rate <= 0) {
    return amount;
  }
  const tax = amount * rate;
  return amount + tax;
}
