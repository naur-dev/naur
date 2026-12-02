package traps

func helper() int {
	return 1
}

func Biggest(a, b int) int {
	return max(a, b)
}

func Local() int {
	helper := func() int { return 2 }
	return helper()
}

func Param(helper func() int) int {
	return helper()
}
