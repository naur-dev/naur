pub fn format(v: f64) -> String {
    format!("{v:.2}")
}

pub fn parse(s: &str) -> f64 {
    s.parse().unwrap()
}
