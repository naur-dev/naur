use crate::util;
use crate::util::format as fmt;

pub struct Money;

impl Money {
    pub fn add(&self, x: f64) -> f64 {
        self.round(x) + 1.0
    }

    pub fn round(&self, x: f64) -> f64 {
        x.round()
    }
}

pub fn total(xs: &mut Vec<f64>) -> String {
    let m = Money;
    xs.push(m.add(1.0));
    fmt(util::parse("1"))
}

pub fn save() {
    total(&mut Vec::new());
}
