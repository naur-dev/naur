from .money import Money


def save():
    return 1


def run(save):
    return save()


def outer():
    def inner():
        return 1

    return inner()


def other():
    return inner()


def build():
    return compile("1", "f", "eval")


def make():
    return User.create()


class Child(Money):
    def round(self, x):
        return super().round(x)
