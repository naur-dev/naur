// Golden fixtures for region extraction (spec section 7, Phase 1).
//
// Each snippet is real code whose expected regions are marked with trailing comments:
//   ... // @region <kind> <qualifiedName> [name=<name>]   on the region's first line
//   ... // @end <qualifiedName>                             on the region's last line
// (`#` instead of `//` in Python.) The name defaults to the last segment of the qualified
// name. Snippets without markers are traps: they must produce no regions.
//
// buildFixtures() combines snippets into at least 20 files per language, deterministically,
// and derives the expected regions from the markers. fixtures/write-fixtures.ts writes them
// to fixtures/regions/<lang>/; a test fails when the committed files are out of date.

import {
  CSHARP,
  CSHARP_EXPLICIT,
  CSHARP_FILE_SCOPED,
  CSHARP_TRAPS,
  GO,
  JAVA,
  RUST,
} from './snippets-rust-go-java-csharp.ts';

export type FixtureLang = 'ts' | 'js' | 'python' | 'rust' | 'go' | 'java' | 'csharp';

export interface ExpectedRegion {
  kind: 'function' | 'method' | 'constructor';
  name: string;
  qualifiedName: string;
  startLine: number;
  endLine: number;
}

export interface FixtureFile {
  lang: FixtureLang;
  /** Path relative to fixtures/regions/<lang>/. */
  path: string;
  source: string;
  expected: ExpectedRegion[];
}

const JS: readonly string[] = [
  String.raw`function computeTotal(items) { // @region function computeTotal
  let total = 0;
  for (const item of items) total += item.price;
  return total;
} // @end computeTotal`,

  String.raw`function* range(start, end) { // @region function range
  for (let i = start; i < end; i++) {
    yield i;
  }
} // @end range`,

  String.raw`const slugify = (text) => { // @region function slugify
  return text
    .toLowerCase()
    .replace(/\s+/g, '-');
}; // @end slugify`,

  String.raw`class Cart {
  constructor(owner) { // @region constructor Cart.constructor
    this.owner = owner;
    this.items = [];
  } // @end Cart.constructor

  add(item) { // @region method Cart.add
    this.items.push(item);
    return this;
  } // @end Cart.add

  get size() { // @region method Cart.size
    const n = this.items.length;
    return n;
  } // @end Cart.size

  set size(value) { // @region method Cart.size
    this.items.length = value;
    this.touched = true;
  } // @end Cart.size

  static empty(owner) { // @region method Cart.empty
    const cart = new Cart(owner);
    return cart;
  } // @end Cart.empty

  #secret() { // @region method Cart.#secret
    const s = 1;
    return s;
  } // @end Cart.#secret
}`,

  String.raw`class Button {
  handleClick = (event) => { // @region method Button.handleClick
    event.preventDefault();
    this.clicked = true;
  }; // @end Button.handleClick
}`,

  String.raw`const api = {
  fetchUser(id) { // @region method api.fetchUser
    const url = '/users/' + id;
    return fetch(url);
  }, // @end api.fetchUser
  save: async (user) => { // @region method api.save
    const body = JSON.stringify(user);
    return fetch('/users', { method: 'POST', body });
  }, // @end api.save
  nested: {
    'quoted-key': function () { // @region method api.nested.quoted-key
      const a = 1;
      return a;
    }, // @end api.nested.quoted-key
  },
};`,

  String.raw`module.exports.parseRange = function (text) { // @region function module.exports.parseRange name=module.exports.parseRange
  const [a, b] = text.split('-');
  return [Number(a), Number(b)];
}; // @end module.exports.parseRange`,

  // Traps: one-liners, callbacks, IIFEs and named callbacks are not regions.
  String.raw`const add = (a, b) => a + b;
const double = (n) => {
  return n * 2; };
[1, 2, 3].forEach((n) => {
  console.log(n);
  console.log(n * 2);
});
(function () {
  const local = 1;
  return local;
})();
setTimeout(function later() {
  const x = 1;
  return x;
}, 10);`,

  String.raw`function outer(list) { // @region function outer
  function inner(x) { // @region function outer.inner
    const y = x + 1;
    return y;
  } // @end outer.inner
  return list.map(inner);
} // @end outer`,

  String.raw`export async function loadConfig(path) { // @region function loadConfig
  const text = await readFile(path, 'utf8');
  return JSON.parse(text);
} // @end loadConfig`,

  String.raw`export default function () { // @region function default
  const value = compute();
  return value;
} // @end default`,

  String.raw`const Store = class {
  get(key) { // @region method Store.get
    const value = this.map.get(key);
    return value;
  } // @end Store.get
};`,

  String.raw`describe('suite', () => {
  function helper(n) { // @region function helper
    const m = n * 2;
    return m;
  } // @end helper
  it('works', () => {
    helper(1);
  });
});`,

  String.raw`var first = function () { // @region function first
    return 1;
  }, // @end first
  second = function () { // @region function second
    return 2;
  }; // @end second`,

  String.raw`class Controller {
  @get('/items') // @region method Controller.list
  list() {
    const items = [];
    return items;
  } // @end Controller.list
}`,

  String.raw`class Timer {
  constructor() { // @region constructor Timer.constructor
    this.tick = () => { // @region function Timer.constructor.this.tick name=this.tick
      this.count += 1;
      return this.count;
    }; // @end Timer.constructor.this.tick
  } // @end Timer.constructor
}`,

  String.raw`const grüße = (name) => { // @region function grüße
  // Grüße auf Deutsch
  return 'Hallo ' + name;
}; // @end grüße`,

  String.raw`export default {
  data() { // @region method default.data
    const state = { count: 0 };
    return state;
  }, // @end default.data
  methods: {
    save() { // @region method default.methods.save
      const ok = persist(this);
      return ok;
    }, // @end default.methods.save
  },
};`,

  String.raw`const registry = {
  Inner: class {
    go() { // @region method registry.Inner.go
      const step = 1;
      return step;
    } // @end registry.Inner.go
  },
};`,
];

const JSX: readonly string[] = [
  String.raw`export function Badge(props) { // @region function Badge
  const label = props.label.toUpperCase();
  return <span className="badge">{label}</span>;
} // @end Badge`,
];

const TS: readonly string[] = [
  // Overload signatures have no body and are not regions.
  String.raw`function format(value: string): string;
function format(value: number): string;
function format(value: string | number): string { // @region function format
  const text = String(value);
  return text.trim();
} // @end format`,

  String.raw`abstract class Shape {
  abstract area(): number;
  describe(): string { // @region method Shape.describe
    const a = this.area();
    return 'area ' + a;
  } // @end Shape.describe
}`,

  // Trap: interfaces and function types have no bodies.
  String.raw`interface Repository<T> {
  find(id: string): Promise<T>;
  save(item: T): Promise<void>;
  remove(id: string): Promise<void>;
}
type Handler = (event: Event) => void;`,

  String.raw`namespace Billing {
  export function invoice(total: number): string { // @region function Billing.invoice
    const rounded = Math.round(total);
    return 'INV-' + rounded;
  } // @end Billing.invoice
}`,

  String.raw`export class UserService {
  constructor(private readonly repo: Repository<User>) { // @region constructor UserService.constructor
    this.cache = new Map();
  } // @end UserService.constructor

  @Cached() // @region method UserService.findById
  public async findById<T>(id: string): Promise<T | undefined> {
    const user = await this.repo.find(id);
    return user as T;
  } // @end UserService.findById
}`,

  String.raw`export const toCents = (amount: number): number => { // @region function toCents
  const cents = amount * 100;
  return Math.round(cents);
}; // @end toCents`,

  String.raw`namespace Outer.Inner {
  export const helper = function (): void { // @region function Outer.Inner.helper
    const x = 1;
    console.log(x);
  }; // @end Outer.Inner.helper
}`,

  String.raw`class Panel {
  private onResize = (width: number): void => { // @region method Panel.onResize
    this.width = width;
    this.dirty = true;
  }; // @end Panel.onResize
  width = 0;
  dirty = false;
}`,

  // Trap: enums and ambient declarations have no bodies.
  String.raw`enum Color {
  Red,
  Green,
}
declare function external(a: number): number;`,

  String.raw`export default class {
  render(): string { // @region method default.render
    const html = '<div></div>';
    return html;
  } // @end default.render
}`,

  String.raw`export const handlers = {
  onStart(ctx: Context): void { // @region method handlers.onStart
    ctx.log('start');
    ctx.count++;
  }, // @end handlers.onStart
} satisfies Record<string, unknown>;`,

  String.raw`export function parseQuery<T extends Record<string, string>>( // @region function parseQuery
  query: string,
  defaults: T,
): T {
  const params = new URLSearchParams(query);
  return { ...defaults, ...Object.fromEntries(params) } as T;
} // @end parseQuery`,

  // Trap: decorators do not make a one-line method a region.
  String.raw`class Api {
  @get('/ping')
  @cache()
  ping() { return 'pong'; }
}`,
];

/** TypeScript that is not valid TSX (angle-bracket type assertions). */
const TS_NOT_TSX: readonly string[] = [
  String.raw`const castHandler = <Handler>((event: Event) => { // @region function castHandler
  event.preventDefault();
  return true;
}); // @end castHandler`,
];

const TSX: readonly string[] = [
  String.raw`export function Greeting({ name }: Props) { // @region function Greeting
  const text = 'Hello ' + name;
  return <h1 className="greeting">{text}</h1>;
} // @end Greeting`,

  String.raw`const Counter = () => { // @region function Counter
  const [count, setCount] = useState(0);
  const increment = () => { // @region function Counter.increment
    setCount(count + 1);
    track('increment');
  }; // @end Counter.increment
  return <button onClick={increment}>{count}</button>;
}; // @end Counter`,

  String.raw`export const List = ({ items }: { items: string[] }) => ( // @region function List
  <ul>
    {items.map((item) => (
      <li key={item}>{item}</li>
    ))}
  </ul>
); // @end List`,
];

const PYTHON: readonly string[] = [
  String.raw`def compute_total(items):  # @region function compute_total
    total = 0
    for item in items:
        total += item.price
    return total  # @end compute_total`,

  String.raw`@cache  # @region function fib
def fib(n):
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)  # @end fib`,

  String.raw`class Account:
    def __init__(self, owner):  # @region constructor Account.__init__
        self.owner = owner
        self.balance = 0  # @end Account.__init__

    def deposit(self, amount):  # @region method Account.deposit
        if amount <= 0:
            raise ValueError("amount must be positive")
        self.balance += amount  # @end Account.deposit

    @property  # @region method Account.total
    def total(self):
        value = self.balance
        return value  # @end Account.total

    @total.setter  # @region method Account.total
    def total(self, value):
        self.balance = value
        self.changed = True  # @end Account.total

    @staticmethod  # @region method Account.validate
    def validate(amount):
        ok = amount > 0
        return ok  # @end Account.validate

    @staticmethod
    def short(amount):
        return amount`,

  String.raw`async def fetch_all(urls):  # @region function fetch_all
    async def fetch_one(url):  # @region function fetch_all.fetch_one
        response = await client.get(url)
        return response.json()  # @end fetch_all.fetch_one
    return [await fetch_one(u) for u in urls]  # @end fetch_all`,

  String.raw`class Outer:
    class Inner:
        def method(self):  # @region method Outer.Inner.method
            value = 1
            return value  # @end Outer.Inner.method`,

  // Traps: lambdas and functions under 3 non-blank lines are not regions.
  String.raw`square = lambda x: x * x
def tiny(): return 1
def short(a):
    return a`,

  String.raw`def parse_range(text: str, sep: str = "-") -> tuple[int, int]:  # @region function parse_range
    """Parse a range like 1-5."""
    start, end = text.split(sep)
    return int(start), int(end)  # @end parse_range`,

  String.raw`class Report:
    def render(self, rows):  # @region method Report.render
        def fmt(row):  # @region function Report.render.fmt
            text = str(row)
            return text.strip()  # @end Report.render.fmt
        return "\n".join(fmt(r) for r in rows)  # @end Report.render`,

  String.raw`def chunks(  # @region function chunks
    items,
    size,
):
    for i in range(0, len(items), size):
        yield items[i : i + size]  # @end chunks`,

  String.raw`if __name__ == "__main__":
    def main():  # @region function main
        args = parse()
        run(args)  # @end main
    main()`,

  String.raw`@dataclass
class Point:
    x: int
    y: int

    def distance(self, other):  # @region method Point.distance
        dx = self.x - other.x
        dy = self.y - other.y
        return (dx * dx + dy * dy) ** 0.5  # @end Point.distance`,

  String.raw`def grüße(name):  # @region function grüße
    # Grüße auf Deutsch
    text = f"Hallo {name}"
    return text  # @end grüße`,

  String.raw`@app.route("/items")  # @region function list_items
@login_required
def list_items():
    items = load()
    return render(items)  # @end list_items`,

  String.raw`class Client:
    @classmethod  # @region method Client.create
    def create(cls):
        client = cls()
        return client  # @end Client.create

    async def close(self):  # @region method Client.close
        await self.session.close()
        self.closed = True  # @end Client.close`,

  String.raw`def process(data):  # @region function process

    # step one
    cleaned = clean(data)

    return cleaned  # @end process`,

  // @overload stubs (body only `...`) are not regions; neither is a decorated one-liner.
  // Functions under `if` in a class body are still methods.
  String.raw`class Shape:
    @overload
    def area(self, unit: str) -> float:
        ...
    @overload
    def area(self) -> float:
        """Area in square metres."""
        ...
    def area(self, unit=None):  # @region method Shape.area
        value = self.w * self.h
        return convert(value, unit)  # @end Shape.area

    if TYPE_CHECKING:
        def debug(self):  # @region method Shape.debug
            info = repr(self)
            return info  # @end Shape.debug


@decorator
@another
def tiny_decorated(): return 1`,

  String.raw`class Repository(Protocol):
    def find(self, key: str) -> object:
        """Find an object by key."""
        ...

    def save(self, item: object) -> None:
        ...
        # stubs may end with a comment`,
];

const MARKER = /(?:\/\/|#)\s*@(region|end)\s+(.*)$/;

/** Derives expected regions from the @region / @end markers in a file. */
export function expectedRegions(source: string): ExpectedRegion[] {
  const open: {
    qualifiedName: string;
    name: string;
    kind: ExpectedRegion['kind'];
    line: number;
  }[] = [];
  const done: ExpectedRegion[] = [];
  source.split(/\r\n|\r|\n/).forEach((text, index) => {
    const match = MARKER.exec(text);
    if (!match) return;
    const line = index + 1;
    const [kind, qualifiedName, ...rest] = (match[2] ?? '').trim().split(/\s+/);
    if (match[1] === 'region') {
      if (kind !== 'function' && kind !== 'method' && kind !== 'constructor') {
        throw new Error(`line ${line}: bad region kind "${kind}"`);
      }
      if (!qualifiedName) throw new Error(`line ${line}: region without a name`);
      const explicit = rest.find((part) => part.startsWith('name='));
      const name = explicit
        ? explicit.slice('name='.length)
        : (qualifiedName.split('.').pop() as string);
      open.push({ qualifiedName, name, kind, line });
      return;
    }
    const endName = kind;
    const top = open.pop();
    if (!top || top.qualifiedName !== endName) {
      throw new Error(
        `line ${line}: @end ${endName} does not close ${top?.qualifiedName ?? 'anything'}`,
      );
    }
    done.push({
      kind: top.kind,
      name: top.name,
      qualifiedName: top.qualifiedName,
      startLine: top.line,
      endLine: line,
    });
  });
  if (open.length > 0)
    throw new Error(`unclosed regions: ${open.map((o) => o.qualifiedName).join(', ')}`);
  return done.sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
}

interface Plan {
  lang: FixtureLang;
  comment: string;
  pool: readonly string[];
  /**
   * Per file index: extension, extra snippets, an optional preamble (for example Go's
   * `package` clause), and optionally snippets that replace the pool picks for that file.
   */
  variant(index: number): {
    ext: string;
    extra: readonly string[];
    preamble?: string;
    replace?: readonly string[];
  };
}

const PLANS: readonly Plan[] = [
  {
    lang: 'js',
    comment: '//',
    pool: JS,
    variant: (i) => {
      const exts = ['.js', '.mjs', '.cjs', '.jsx'] as const;
      const ext = exts[i % exts.length] as string;
      return { ext, extra: ext === '.jsx' ? JSX : [] };
    },
  },
  {
    lang: 'ts',
    comment: '//',
    pool: [...TS, ...JS],
    variant: (i) => {
      const exts = ['.ts', '.tsx', '.mts', '.cts'] as const;
      const ext = exts[i % exts.length] as string;
      const extra =
        ext === '.tsx' ? [TSX[i % TSX.length] as string] : ext === '.cts' ? TS_NOT_TSX : [];
      return { ext, extra };
    },
  },
  { lang: 'python', comment: '#', pool: PYTHON, variant: () => ({ ext: '.py', extra: [] }) },
  { lang: 'rust', comment: '//', pool: RUST, variant: () => ({ ext: '.rs', extra: [] }) },
  {
    lang: 'go',
    comment: '//',
    pool: GO,
    variant: () => ({ ext: '.go', extra: [], preamble: 'package fixtures' }),
  },
  {
    lang: 'java',
    comment: '//',
    pool: JAVA,
    variant: () => ({ ext: '.java', extra: [], preamble: 'package fixtures;' }),
  },
  {
    lang: 'csharp',
    comment: '//',
    pool: CSHARP,
    // Every sixth file is a file-scoped namespace file (its traps have no markers to qualify).
    variant: (i) =>
      i % 6 === 4
        ? { ext: '.cs', extra: [], replace: [CSHARP_FILE_SCOPED, ...CSHARP_TRAPS] }
        : { ext: '.cs', extra: i % 3 === 0 ? [CSHARP_EXPLICIT] : [] },
  },
];

/** Number of fixture files per language (spec: at least 20). */
export const FILES_PER_LANGUAGE = 24;

/** Builds every fixture file, deterministically. */
export function buildFixtures(): FixtureFile[] {
  const files: FixtureFile[] = [];
  for (const plan of PLANS) {
    const n = plan.pool.length;
    const used = new Set<number>();
    for (let i = 0; i < FILES_PER_LANGUAGE; i++) {
      const { ext, extra, preamble, replace } = plan.variant(i);
      // Two snippets cycle through the whole pool, so every snippet appears at least once.
      const indices = [...new Set([i % n, (i + FILES_PER_LANGUAGE) % n, (i * 7 + 2) % n])];
      for (const k of indices) used.add(k);
      const picks = replace ?? indices.map((k) => plan.pool[k] as string);
      const header = `${plan.comment} Generated by fixtures/make-fixtures.ts. Do not edit.`;
      const body = [header, ...(preamble ? [preamble] : []), ...picks, ...extra].join('\n\n');
      // Every fourth file uses CRLF line endings; one in six ends without a final newline.
      const lf = i % 6 === 5 ? body : `${body}\n`;
      const source = i % 4 === 3 ? lf.replace(/\n/g, '\r\n') : lf;
      const path = `${String(i + 1).padStart(2, '0')}${ext}`;
      files.push({ lang: plan.lang, path, source, expected: expectedRegions(source) });
    }
    if (used.size !== n) {
      throw new Error(`${plan.lang}: ${n - used.size} snippets are not used in any fixture file`);
    }
  }
  return files;
}
