import fallback, { parse } from './util.js';

function helper() {
  return 1;
}

export function shadow(helper) {
  return helper();
}

export function useDefault() {
  return fallback(1);
}

export function middleware(next) {
  next();
}

export function twice() {
  return parse(parse('1'));
}
