package calc;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class CalcTest {
  @Test
  void keepsValuesInsideTheRange() {
    assertEquals(5, Calc.clamp(5, 1, 10));
  }

  @Test
  void raisesValuesBelowTheRange() {
    assertEquals(1, Calc.clamp(-3, 1, 10));
  }

  @Test
  void lowersValuesAboveTheRange() {
    assertEquals(10, Calc.clamp(42, 1, 10));
  }

  @Test
  void addsPrices() {
    assertEquals(6, Calc.total(new int[] {1, 2, 3}));
  }

  @Test
  void isZeroForNoPrices() {
    assertEquals(0, Calc.total(new int[] {}));
  }
}
