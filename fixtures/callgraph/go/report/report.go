package report

import "example.com/shop/money"

func Report(items []float64) string {
	text := money.Total(items)
	Save()
	helper()
	return text
}

func helper() {
	var list []int
	_ = len(list)
}
