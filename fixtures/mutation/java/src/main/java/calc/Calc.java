package calc;

public final class Calc {
  private Calc() {}

  public static int clamp(int value, int low, int high) {
    if (value < low) {
      return low;
    }
    if (value > high) {
      return high;
    }
    return value;
  }

  public static int total(int[] prices) {
    int sum = 0;
    for (int price : prices) {
      sum = sum + price;
    }
    return sum;
  }
}
