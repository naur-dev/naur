function format(value) {
  return value.toFixed(2);
}

function parse(text) {
  return Number(text);
}

module.exports = { format, parse };
