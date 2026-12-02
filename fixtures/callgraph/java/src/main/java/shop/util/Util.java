package shop.util;

public final class Util {
  public static String format(double v) {
    return String.format("%.2f", v);
  }

  public static double parse(String s) {
    return Double.parseDouble(s);
  }
}
