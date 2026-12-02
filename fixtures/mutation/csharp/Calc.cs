namespace NaurFixture;

public static class Calc
{
    public static int Clamp(int value, int low, int high)
    {
        if (value < low)
        {
            return low;
        }
        if (value > high)
        {
            return high;
        }
        return value;
    }

    public static int Total(int[] prices)
    {
        var sum = 0;
        foreach (var price in prices)
        {
            sum = sum + price;
        }
        return sum;
    }
}
