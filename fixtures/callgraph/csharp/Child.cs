namespace Shop.Billing;

public class Child : Money
{
    public double Twice(double x)
    {
        return base.Round(x) * 2;
    }

    public int Helper(int x)
    {
        return x;
    }

    public int Local()
    {
        System.Func<int, int> Helper = x => x + 1;
        return Helper(1);
    }
}
