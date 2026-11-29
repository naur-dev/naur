// Golden-fixture snippets for Rust, Go, Java and C# (Phase 2). Marker syntax is described in
// make-fixtures.ts. Snippets without markers are traps that must produce no regions.

export const RUST: readonly string[] = [
  String.raw`pub fn compute_total(items: &[Item]) -> u64 { // @region function compute_total
    let mut total = 0;
    for item in items { total += item.price; }
    total
} // @end compute_total`,

  String.raw`pub struct Cart<T> {
    items: Vec<T>,
}

impl<T: Clone> Cart<T> {
    pub fn new() -> Self { // @region method Cart.new
        let items = Vec::new();
        Cart { items }
    } // @end Cart.new

    #[inline] // @region method Cart.add
    pub fn add(&mut self, item: T) -> &mut Self {
        self.items.push(item);
        self
    } // @end Cart.add

    pub fn len(&self) -> usize { self.items.len() }
}`,

  // The same method name in two trait impls of one type.
  String.raw`impl fmt::Display for Money {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { // @region method Money.fmt
        let cents = self.0 % 100;
        write!(f, "{}.{:02}", self.0 / 100, cents)
    } // @end Money.fmt
}

impl fmt::Debug for Money {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { // @region method Money.fmt
        let raw = self.0;
        write!(f, "Money({})", raw)
    } // @end Money.fmt
}`,

  String.raw`pub trait Shape {
    fn area(&self) -> f64;
    fn describe(&self) -> String { // @region method Shape.describe
        let a = self.area();
        format!("area {}", a)
    } // @end Shape.describe
}`,

  String.raw`mod parser {
    pub fn parse(text: &str) -> Vec<u32> { // @region function parser.parse
        fn digit(c: char) -> Option<u32> { // @region function parser.parse.digit
            let d = c.to_digit(10);
            d
        } // @end parser.parse.digit
        let to_num = |c: char| digit(c);
        text.chars().filter_map(to_num).collect()
    } // @end parser.parse
}`,

  // Trap: test modules and test functions are test code, not regions.
  String.raw`#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_items() {
        let mut cart = Cart::new();
        cart.add(1);
        assert_eq!(cart.len(), 1);
    }

    fn helper() -> u32 {
        let x = 1;
        x + 1
    }
}`,

  String.raw`#[test]
fn standalone_test() {
    let v = compute();
    assert!(v > 0);
}

#[tokio::test]
async fn async_test() {
    let v = fetch().await;
    assert!(v.is_ok());
}`,

  String.raw`pub async fn fetch_all<T>(urls: Vec<String>) -> Vec<T> // @region function fetch_all
where
    T: DeserializeOwned,
{
    let mut out = Vec::new();
    for u in urls { out.push(get(&u).await); }
    out
} // @end fetch_all`,

  String.raw`#[cfg(feature = "metrics")] // @region function record
// counts one event
fn record(name: &str) {
    let key = name.to_owned();
    METRICS.inc(key);
} // @end record`,

  // Trap: one-liners and closures.
  String.raw`fn tiny() -> u32 { 1 }
const F: fn() -> u32 = || 2;`,

  String.raw`impl<T> From<Vec<T>> for Stack<T> {
    fn from(items: Vec<T>) -> Self { // @region method Stack.from
        let mut s = Stack::default();
        s.items = items;
        s
    } // @end Stack.from
}

pub unsafe fn raw_copy(src: *const u8, dst: *mut u8, n: usize) { // @region function raw_copy
    for i in 0..n {
        *dst.add(i) = *src.add(i);
    }
} // @end raw_copy`,

  // Trap: foreign function declarations have no body.
  String.raw`extern "C" {
    fn abs(input: i32) -> i32;
    fn labs(input: i64) -> i64;
    fn llabs(input: i64) -> i64;
}`,

  String.raw`pub mod api {
    pub mod v1 {
        pub fn handler(req: Request) -> Response { // @region function api.v1.handler
            let body = req.body();
            Response::new(body)
        } // @end api.v1.handler
    }
}`,

  String.raw`impl<'a> Visitor for &'a mut Walker {
    fn visit(&mut self, node: &Node) { // @region method Walker.visit
        self.depth += 1;
        node.accept(self);
    } // @end Walker.visit
}

impl Handler for Box<dyn Fn(u32) -> u32> {
    fn handle(&self, v: u32) -> u32 { // @region method Box.handle
        let out = (self)(v);
        out + 1
    } // @end Box.handle
}`,

  // Trap: code compiled only for tests, however the cfg is written.
  String.raw`#[cfg(all(test, unix))]
mod unix_tests {
    fn helper() -> u32 {
        let x = 1;
        x + 1
    }
}

mod inner_tests {
    #![cfg(test)]
    fn helper() -> u32 {
        let x = 2;
        x + 2
    }
}

#[cfg(test)]
impl Walker {
    fn only_for_tests(&self) -> u32 {
        let d = self.depth;
        d * 2
    }
}`,
];

export const GO: readonly string[] = [
  String.raw`func ComputeTotal(items []Item) int { // @region function ComputeTotal
	total := 0
	for _, it := range items {
		total += it.Price
	}
	return total
} // @end ComputeTotal`,

  String.raw`func (s *Server) Handle(w http.ResponseWriter, r *http.Request) { // @region method Server.Handle
	body := s.render(r)
	w.Write(body)
} // @end Server.Handle`,

  String.raw`func (l List[T]) Len() int { // @region method List.Len
	n := len(l.items)
	return n
} // @end List.Len

func (l *List[T]) Push(v T) { // @region method List.Push
	l.items = append(l.items, v)
	l.size++
} // @end List.Push`,

  String.raw`func Map[T, U any](xs []T, f func(T) U) []U { // @region function Map
	out := make([]U, 0, len(xs))
	for _, x := range xs {
		out = append(out, f(x))
	}
	return out
} // @end Map`,

  // Trap: function literals, interfaces and one-liners are not regions.
  String.raw`var handler = func(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(200)
	w.Write(nil)
}

type Store interface {
	Get(key string) (string, error)
	Put(key, value string) error
}

func tiny() int { return 1 }`,

  String.raw`func init() { // @region function init
	register("a")
	register("b")
} // @end init

func init() { // @region function init
	register("c")
	register("d")
} // @end init`,

  String.raw`func (Server) Close() error { // @region method Server.Close
	log.Println("closing")
	return nil
} // @end Server.Close`,

  String.raw`// Load reads the configuration file.
func Load(path string) (*Config, error) { // @region function Load
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return parse(data)
} // @end Load`,

  String.raw`func Run(ctx context.Context) error { // @region function Run
	done := make(chan struct{})
	go func() {
		defer close(done)
		work(ctx)
	}()
	<-done
	return nil
} // @end Run`,
];

export const JAVA: readonly string[] = [
  String.raw`public class Invoice {
    private final List<Line> lines;

    public Invoice() { // @region constructor Invoice.Invoice
        this.lines = new ArrayList<>();
        this.total = 0;
    } // @end Invoice.Invoice

    public Invoice(List<Line> lines) { // @region constructor Invoice.Invoice
        this.lines = lines;
        this.total = sum(lines);
    } // @end Invoice.Invoice

    public long total(int discount) { // @region method Invoice.total
        long sum = sum(lines);
        return sum - discount;
    } // @end Invoice.total

    public long total(String code) { // @region method Invoice.total
        int discount = lookup(code);
        return total(discount);
    } // @end Invoice.total
}`,

  String.raw`@Service
public class UserService {
    @Override // @region method UserService.toString
    public String toString() {
        String name = getClass().getSimpleName();
        return name;
    } // @end UserService.toString

    @Transactional
    @Deprecated
    public void ping() { log("ping"); }
}`,

  String.raw`public interface Repository<T> {
    T find(String id);

    default T findOrThrow(String id) { // @region method Repository.findOrThrow
        T item = find(id);
        if (item == null) throw new NotFoundException(id);
        return item;
    } // @end Repository.findOrThrow
}

abstract class Base {
    abstract void run();
    protected abstract int size();
}`,

  String.raw`enum Op {
    ADD {
        int apply(int a, int b) { // @region method Op.ADD.apply
            int r = a + b;
            return r;
        } // @end Op.ADD.apply
    };

    abstract int apply(int a, int b);

    static Op parse(String s) { // @region method Op.parse
        String key = s.trim().toUpperCase();
        return valueOf(key);
    } // @end Op.parse
}`,

  String.raw`public record Point(int x, int y) {
    public Point { // @region constructor Point.Point
        if (x < 0) throw new IllegalArgumentException();
        if (y < 0) throw new IllegalArgumentException();
    } // @end Point.Point

    double distance(Point other) { // @region method Point.distance
        int dx = x - other.x;
        return Math.sqrt(dx * dx);
    } // @end Point.distance
}`,

  String.raw`class Outer {
    static class Inner {
        void work() { // @region method Outer.Inner.work
            int a = 1;
            process(a);
        } // @end Outer.Inner.work
    }

    Runnable task = () -> {
        step();
        step();
    };

    void start() { // @region method Outer.start
        Runnable r = new Runnable() {
            public void run() { // @region method Outer.start.r.run
                step();
                step();
            } // @end Outer.start.r.run
        };
        r.run();
    } // @end Outer.start
}`,

  String.raw`class Util {
    static <T> List<T> listOf(T... items) { // @region method Util.listOf
        List<T> out = new ArrayList<>();
        Collections.addAll(out, items);
        return out;
    } // @end Util.listOf

    static <T> List<T> listOf(Collection<? extends T> items) { // @region method Util.listOf
        List<T> out = new ArrayList<>(items);
        return out;
    } // @end Util.listOf
}`,

  // Trap: initializer blocks are not regions.
  String.raw`class Config {
    static {
        load();
        verify();
    }

    {
        init();
        check();
    }
}`,

  String.raw`enum Strategy {
    FAST {
        int cost(int n) { // @region method Strategy.FAST.cost
            int c = n / 2;
            return c;
        } // @end Strategy.FAST.cost
    },
    SLOW {
        int cost(int n) { // @region method Strategy.SLOW.cost
            int c = n * 2;
            return c;
        } // @end Strategy.SLOW.cost
    };

    abstract int cost(int n);
}`,

  String.raw`class Grüße {
    String hallo(String name) { // @region method Grüße.hallo
        String text = "Hallo " + name;
        return text;
    } // @end Grüße.hallo
}`,
];

export const CSHARP: readonly string[] = [
  String.raw`public class Invoice
{
    public Invoice() // @region constructor Invoice.Invoice
    {
        Lines = new List<Line>();
    } // @end Invoice.Invoice

    public Invoice(IEnumerable<Line> lines) : this() // @region constructor Invoice.Invoice
    {
        Lines.AddRange(lines);
    } // @end Invoice.Invoice

    public bool TryParse(string text, out int value) // @region method Invoice.TryParse
    {
        value = 0;
        return int.TryParse(text, out value);
    } // @end Invoice.TryParse

    public bool TryParse(string text, ref int value) // @region method Invoice.TryParse
    {
        var ok = int.TryParse(text, out var parsed);
        value = parsed;
        return ok;
    } // @end Invoice.TryParse
}`,

  String.raw`namespace Billing.Api
{
    [ApiController]
    public class OrdersController : ControllerBase
    {
        [HttpGet("{id}")] // @region method Billing.Api.OrdersController.Get
        public IActionResult Get(int id)
        {
            int Clamp(int v) // @region function Billing.Api.OrdersController.Get.Clamp
            {
                var max = 100;
                return Math.Min(v, max);
            } // @end Billing.Api.OrdersController.Get.Clamp
            return Ok(Clamp(id));
        } // @end Billing.Api.OrdersController.Get
    }
}`,

  // Trap: properties, operators, destructors, one-line expression bodies and interface
  // members without a body are not regions.
  String.raw`public class Money
{
    public decimal Amount { get; set; }

    public decimal Rounded
    {
        get { return Math.Round(Amount, 2); }
        set { Amount = value; }
    }

    public static Money operator +(Money a, Money b)
    {
        var sum = a.Amount + b.Amount;
        return new Money { Amount = sum };
    }

    ~Money()
    {
        Release();
        Log();
    }

    public override string ToString() => Amount.ToString("F2");
}

public interface IRepository<T>
{
    T Find(string id);
    void Save(T item);
}`,

  String.raw`public static class Util
{
    public static List<T> ListOf<T>(params T[] items) // @region method Util.ListOf
    {
        var list = new List<T>(items);
        return list;
    } // @end Util.ListOf

    public static List<T> ListOf<T>(IEnumerable<T> items) => // @region method Util.ListOf
        items
            .Where(x => x != null)
            .ToList(); // @end Util.ListOf
}`,

  String.raw`public struct Vector
{
    public double Length() // @region method Vector.Length
    {
        var sq = X * X + Y * Y;
        return Math.Sqrt(sq);
    } // @end Vector.Length
}

public record Person(string Name)
{
    public string Greet() // @region method Person.Greet
    {
        var text = "Hi " + Name;
        return text;
    } // @end Person.Greet
}

public interface ILogger
{
    void Log(string message);

    void LogError(string message) // @region method ILogger.LogError
    {
        Log("ERROR " + message);
        Flush();
    } // @end ILogger.LogError
}`,

  String.raw`public class Client
{
    static Client() // @region constructor Client.Client
    {
        Default = new Client();
        Count = 0;
    } // @end Client.Client

    public async Task<string> FetchAsync(Uri uri) // @region method Client.FetchAsync
    {
        var response = await http.GetAsync(uri);
        return await response.Content.ReadAsStringAsync();
    } // @end Client.FetchAsync

    private class Cache
    {
        internal void Clear() // @region method Client.Cache.Clear
        {
            items.Clear();
            hits = 0;
        } // @end Client.Cache.Clear
    }
}`,

  // Trap: lambdas assigned to fields are not regions.
  String.raw`public class Events
{
    public Action OnClick = () =>
    {
        Console.WriteLine("click");
        Count++;
    };

    Func<int, int> twice = x => x * 2;
}`,

  String.raw`public class Worker
{
    [Obsolete]
    [Conditional("DEBUG")]
    public void Trace() => Debug.WriteLine("trace");

    public void Run() // @region method Worker.Run
    {
        Prepare();
        Execute();
    } // @end Worker.Run
}`,
];

/** Explicit interface implementations share a name but not an ID. */
export const CSHARP_EXPLICIT = String.raw`public class Impl : IFoo, IBar
{
    void IFoo.Bar() // @region method Impl.Bar
    {
        Log("foo");
        Count++;
    } // @end Impl.Bar

    void IBar.Bar() // @region method Impl.Bar
    {
        Log("bar");
        Count--;
    } // @end Impl.Bar
}`;

/** A whole file in a file-scoped namespace: the namespace qualifies every type after it. */
export const CSHARP_FILE_SCOPED = String.raw`namespace Fixtures.Scoped;

public class Scheduler
{
    public void Tick() // @region method Fixtures.Scoped.Scheduler.Tick
    {
        Advance();
        Notify();
    } // @end Fixtures.Scoped.Scheduler.Tick
}`;

/** C# trap snippets (no markers), safe to put after a file-scoped namespace. */
export const CSHARP_TRAPS: readonly string[] = CSHARP.filter((s) => !s.includes('@region'));
