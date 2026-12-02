use crate::money::total;

pub fn report(items: &mut Vec<f64>) -> String {
    let text = total(items);
    save();
    helper(1);
    text
}

fn helper(i: i32) {
    let list = vec![i];
    list.round();
}
