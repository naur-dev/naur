package calc

import "testing"

func TestKeepsValuesInsideTheRange(t *testing.T) {
	if got := Clamp(5, 1, 10); got != 5 {
		t.Fatalf("Clamp(5, 1, 10) = %d, want 5", got)
	}
}

func TestRaisesValuesBelowTheRange(t *testing.T) {
	if got := Clamp(-3, 1, 10); got != 1 {
		t.Fatalf("Clamp(-3, 1, 10) = %d, want 1", got)
	}
}

func TestLowersValuesAboveTheRange(t *testing.T) {
	if got := Clamp(42, 1, 10); got != 10 {
		t.Fatalf("Clamp(42, 1, 10) = %d, want 10", got)
	}
}

func TestAddsPrices(t *testing.T) {
	if got := Total([]int{1, 2, 3}); got != 6 {
		t.Fatalf("Total = %d, want 6", got)
	}
}

func TestIsZeroForNoPrices(t *testing.T) {
	if got := Total(nil); got != 0 {
		t.Fatalf("Total(nil) = %d, want 0", got)
	}
}
