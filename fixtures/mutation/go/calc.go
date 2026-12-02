package calc

func Clamp(value, low, high int) int {
	if value < low {
		return low
	}
	if value > high {
		return high
	}
	return value
}

func Total(prices []int) int {
	sum := 0
	for _, price := range prices {
		sum = sum + price
	}
	return sum
}
