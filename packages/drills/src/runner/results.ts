// Test results from each runner's structured output (spec section 10.1, "Verification"):
// JUnit XML (vitest, pytest, Maven surefire, Gradle), jest --json, go test -json, TRX (dotnet)
// and cargo's text output. Every parser is pure and tolerant: unreadable input gives no tests.

export interface TestResult {
  /** Readable test name, for example "invoice > adds VAT" or "tests/test_a.py::test_total". */
  name: string;
  /**
   * failed: the test's own check failed or it threw, which kills a mutant. error: the test
   * could not run (a pytest fixture or collection error), which rejects a mutant.
   */
  status: 'passed' | 'failed' | 'error' | 'skipped';
  /** The failure message, when the runner reports one ("expected -6 to be 6"). */
  message?: string;
}

interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (whole, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#')) {
      const code = lower.startsWith('#x')
        ? Number.parseInt(lower.slice(2), 16)
        : Number.parseInt(lower.slice(1), 10);
      // An out-of-range reference is kept as text rather than throwing.
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[lower] ?? whole;
  });
}

/**
 * A small XML reader for test reports: elements, attributes and nesting. Text, comments,
 * CDATA, processing instructions and doctype are skipped. Not a validating parser.
 */
export function parseXml(xml: string): XmlElement {
  const root: XmlElement = { name: '#document', attributes: {}, children: [] };
  const stack: XmlElement[] = [root];
  // Attribute values are matched whole, so a ">" inside quotes (legal XML) does not end a tag.
  const tag =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[?!][\s\S]*?>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  for (const m of xml.matchAll(tag)) {
    const [, closing, opening, attributeText, selfClosing] = m;
    if (closing) {
      // Pop to the matching element (tolerates unclosed children).
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]?.name === closing) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (!opening) continue;
    const attributes: Record<string, string> = {};
    for (const a of (attributeText ?? '').matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      attributes[a[1] as string] = decodeEntities(a[3] ?? a[4] ?? '');
    }
    const element: XmlElement = { name: opening, attributes, children: [] };
    stack.at(-1)?.children.push(element);
    if (!selfClosing) stack.push(element);
  }
  return root;
}

function* walk(element: XmlElement): Generator<XmlElement> {
  yield element;
  for (const child of element.children) yield* walk(child);
}

/**
 * JUnit XML: <testcase classname name> with <failure>, <error> or <skipped> children.
 * <error> means an exception in the test for surefire, Gradle and vitest (a kill), but a setup
 * or collection error for pytest: pass `errorIsFailure: false` there.
 */
export function parseJUnit(xml: string, options: { errorIsFailure?: boolean } = {}): TestResult[] {
  const errorIsFailure = options.errorIsFailure ?? true;
  const results: TestResult[] = [];
  for (const el of walk(parseXml(xml))) {
    if (el.name !== 'testcase') continue;
    const { classname, name } = el.attributes;
    const failure = el.children.find((c) => c.name === 'failure');
    const errored = el.children.some((c) => c.name === 'error');
    const skipped = el.children.some((c) => c.name === 'skipped');
    const message = (failure ?? el.children.find((c) => c.name === 'error'))?.attributes.message;
    results.push({
      name: classname ? `${classname} > ${name ?? ''}` : (name ?? ''),
      status:
        failure || (errored && errorIsFailure)
          ? 'failed'
          : errored
            ? 'error'
            : skipped
              ? 'skipped'
              : 'passed',
      ...(message ? { message } : {}),
    });
  }
  return results;
}

/** TRX (dotnet test --logger trx): <UnitTestResult testName outcome>. */
export function parseTrx(xml: string): TestResult[] {
  const results: TestResult[] = [];
  for (const el of walk(parseXml(xml))) {
    if (el.name !== 'UnitTestResult') continue;
    const outcome = el.attributes.outcome ?? '';
    results.push({
      name: el.attributes.testName ?? '',
      status: outcome === 'Passed' ? 'passed' : outcome === 'Failed' ? 'failed' : 'skipped',
    });
  }
  return results;
}

/** jest --json: testResults[].assertionResults[] with fullName and status. */
export function parseJestJson(text: string): TestResult[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const files = (json as { testResults?: unknown }).testResults;
  if (!Array.isArray(files)) return [];
  const results: TestResult[] = [];
  for (const file of files) {
    const assertions = (file as { assertionResults?: unknown }).assertionResults;
    if (!Array.isArray(assertions)) continue;
    for (const a of assertions as {
      fullName?: string;
      title?: string;
      status?: string;
      failureMessages?: unknown;
    }[]) {
      const message = Array.isArray(a.failureMessages) ? a.failureMessages.join('\n') : undefined;
      results.push({
        name: a.fullName ?? a.title ?? '',
        status: a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped',
        ...(message ? { message } : {}),
      });
    }
  }
  return results;
}

/** go test -json: one JSON event per line; a test's last pass/fail/skip action counts. */
export function parseGoTestJson(text: string): TestResult[] {
  const status = new Map<string, TestResult['status']>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let event: { Action?: string; Package?: string; Test?: string };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!event.Test) continue;
    const name = `${event.Package ?? ''} > ${event.Test}`;
    if (event.Action === 'pass') status.set(name, 'passed');
    else if (event.Action === 'fail') status.set(name, 'failed');
    else if (event.Action === 'skip') status.set(name, 'skipped');
  }
  return [...status].map(([name, s]) => ({ name, status: s }));
}

/** cargo test text output: "test path::name ... ok | FAILED | ignored". */
export function parseCargoText(text: string): TestResult[] {
  const results: TestResult[] = [];
  for (const m of text.matchAll(
    /^test (\S+)(?: - should panic)? \.\.\. (ok|FAILED|ignored)\s*$/gm,
  )) {
    const outcome = m[2];
    results.push({
      name: m[1] as string,
      status: outcome === 'ok' ? 'passed' : outcome === 'FAILED' ? 'failed' : 'skipped',
    });
  }
  return results;
}
