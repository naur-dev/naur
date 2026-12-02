const { format: fmt } = require('./util');
const u = require('./util');

class Money {
  add(x) {
    return this.round(x) + 1;
  }

  round(x) {
    return Math.round(x);
  }
}

function total(xs) {
  const m = new Money();
  xs.push(m.add(1));
  return fmt(u.parse('1'));
}

function save() {
  total([]);
}

module.exports = { Money, total, save };
