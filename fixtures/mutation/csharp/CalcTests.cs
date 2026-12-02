using Xunit;

namespace NaurFixture;

public class CalcTests
{
    [Fact]
    public void KeepsValuesInsideTheRange() => Assert.Equal(5, Calc.Clamp(5, 1, 10));

    [Fact]
    public void RaisesValuesBelowTheRange() => Assert.Equal(1, Calc.Clamp(-3, 1, 10));

    [Fact]
    public void LowersValuesAboveTheRange() => Assert.Equal(10, Calc.Clamp(42, 1, 10));

    [Fact]
    public void AddsPrices() => Assert.Equal(6, Calc.Total(new[] { 1, 2, 3 }));

    [Fact]
    public void IsZeroForNoPrices() => Assert.Equal(0, Calc.Total(System.Array.Empty<int>()));
}
