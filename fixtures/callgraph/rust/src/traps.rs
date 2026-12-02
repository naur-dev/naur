use crate::util::parse;

pub fn trim_all(s: &str) {
    println!("{}", s.trim());
}

pub fn checks() {
    assert_eq!(crate::util::parse("2"), parse("2"));
}

pub fn shadow(parse: fn(&str) -> f64) -> f64 {
    parse("3")
}
