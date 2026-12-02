package shop.report;

import shop.money.Money;

public class Report {
  public String report(java.util.List<Double> items) {
    String text = Money.total(items);
    save();
    helper(1);
    return text;
  }

  private void helper(int i) {
    java.util.List<Integer> list = new java.util.ArrayList<>();
    list.round();
  }
}
