import { total } from './money';

export function report(items: number[]): string {
  const text = total(items);
  save(text);
  items.forEach((i) => helper(i));
  return text;
}

function helper(i: number): void {
  const list = [i];
  list.round();
}
