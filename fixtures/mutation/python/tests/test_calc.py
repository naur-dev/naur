from calc import clamp, total


def test_keeps_values_inside_the_range():
    assert clamp(5, 1, 10) == 5


def test_raises_values_below_the_range():
    assert clamp(-3, 1, 10) == 1


def test_lowers_values_above_the_range():
    assert clamp(42, 1, 10) == 10


def test_adds_prices():
    assert total([1, 2, 3]) == 6


def test_is_zero_for_no_prices():
    assert total([]) == 0
