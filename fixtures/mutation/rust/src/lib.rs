pub fn clamp(value: i64, low: i64, high: i64) -> i64 {
    if value < low {
        return low;
    }
    if value > high {
        return high;
    }
    value
}

pub fn total(prices: &[i64]) -> i64 {
    let mut sum = 0;
    for price in prices {
        sum = sum + price;
    }
    sum
}
