package shop.money;

import static shop.util.Util.parse;

import shop.util.Util;

public class Money {
  public double add(double x) {
    return round(x) + 1;
  }

  public double round(double x) {
    return Math.round(x);
  }

  public static String total(java.util.List<Double> xs) {
    Money m = new Money();
    xs.add(m.add(1));
    return Util.format(parse("1"));
  }

  public static void save() {
    total(new java.util.ArrayList<>());
  }
}
