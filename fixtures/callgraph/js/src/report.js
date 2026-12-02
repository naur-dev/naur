import { total } from './money.js';

export function report(items) {
  const text = total(items);
  save(text);
  items.forEach((i) => helper(i));
  return text;
}

function helper(i) {
  const list = [i];
  list.round();
}
