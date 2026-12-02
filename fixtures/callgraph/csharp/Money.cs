using Shop.Util;

namespace Shop.Billing;

public class Money
{
    public double Add(double x)
    {
        return Round(x) + 1;
    }

    public double Round(double x)
    {
        return System.Math.Round(x);
    }

    public static string Total(System.Collections.Generic.List<double> xs)
    {
        var m = new Money();
        xs.Add(m.Add(1));
        return Formatter.Format(Formatter.Parse("1"));
    }

    public static void Save()
    {
        Total(new System.Collections.Generic.List<double>());
    }
}
