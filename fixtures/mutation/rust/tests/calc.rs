use naur_fixture::{clamp, total};

#[test]
fn keeps_values_inside_the_range() {
    assert_eq!(clamp(5, 1, 10), 5);
}

#[test]
fn raises_values_below_the_range() {
    assert_eq!(clamp(-3, 1, 10), 1);
}

#[test]
fn lowers_values_above_the_range() {
    assert_eq!(clamp(42, 1, 10), 10);
}

#[test]
fn adds_prices() {
    assert_eq!(total(&[1, 2, 3]), 6);
}

#[test]
fn is_zero_for_no_prices() {
    assert_eq!(total(&[]), 0);
}
