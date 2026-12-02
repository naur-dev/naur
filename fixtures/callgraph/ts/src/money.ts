import { format as fmt } from './util';
import * as u from './util';

export class Money {
  add(x: number): number {
    return this.round(x) + 1;
  }

  round(x: number): number {
    return Math.round(x);
  }
}

export function total(xs: number[]): string {
  const m = new Money();
  xs.push(m.add(1));
  return fmt(u.parse('1'));
}

export function save(): void {
  total([]);
}
