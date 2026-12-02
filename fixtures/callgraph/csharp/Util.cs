namespace Shop.Util;

public static class Formatter
{
    public static string Format(double v)
    {
        return v.ToString("F2");
    }

    public static double Parse(string s)
    {
        return double.Parse(s);
    }
}
