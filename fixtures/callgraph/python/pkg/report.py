from .money import total


def report(items):
    text = total(items)
    save(text)
    for i in items:
        helper(i)
    return text


def helper(i):
    lst = [i]
    lst.round()
