package util

import (
	"fmt"
	"strconv"
)

func Format(v float64) string {
	return fmt.Sprintf("%.2f", v)
}

func Parse(s string) float64 {
	v, _ := strconv.ParseFloat(s, 64)
	return v
}
