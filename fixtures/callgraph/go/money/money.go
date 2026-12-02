package money

import (
	"strings"

	u "example.com/shop/util"
)

type Money struct{}

func (m Money) Add(x float64) float64 {
	return m.Round(x) + 1
}

func (m Money) Round(x float64) float64 {
	return x
}

func Total(xs []float64) string {
	m := Money{}
	_ = strings.TrimSpace(" ")
	_ = m.Add(1)
	return u.Format(u.Parse("1"))
}

func Save() {
	Total(nil)
}
