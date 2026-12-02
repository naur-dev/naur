import fallback, { parse } from './util';
import { Money } from './money';

function helper(): number {
  return 1;
}

export function shadow(helper: () => number): number {
  return helper();
}

export class Child extends Money {
  round(x: number): number {
    return super.round(x);
  }
}

export function useDefault(): string {
  return fallback(1);
}

export function bytes(): unknown {
  return Buffer.from('x');
}

export function middleware(next: () => void): void {
  next();
}

export function twice(): number {
  return parse(String(parse('1')));
}
