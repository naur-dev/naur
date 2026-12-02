export function format(value: number): string {
  return value.toFixed(2);
}

export function parse(text: string): number {
  return Number(text);
}
