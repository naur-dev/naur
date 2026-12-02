from pkg.util import format_money as fmt
from pkg import util


class Money:
    def add(self, x):
        return self.round(x) + 1

    def round(self, x):
        return round(x)


def total(xs):
    m = Money()
    xs.append(m.add(1))
    return fmt(util.parse("1"))


def save():
    total([])
