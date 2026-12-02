using Shop.Billing;

namespace Shop.Reports;

public class Report
{
    public string Build(System.Collections.Generic.List<double> items)
    {
        var text = Money.Total(items);
        Save();
        Helper(1);
        return text;
    }

    private void Helper(int i)
    {
        var list = new System.Collections.Generic.List<int>();
        list.Round();
    }
}
