use shop::util::parse;

#[test]
fn parses() {
    assert_eq!(parse("1"), 1.0);
    shop::money::save();
    std::mem::drop(1);
}
