// The drill terminal UI (spec section 15.2): start, drill, feedback and end screens.
// Keys: ↑/↓ move, Enter answers, Space toggles (choose all), 1–9 pick an option, h hint,
// s skip, q (or Esc, Ctrl+C) quits and saves. Fits 80 columns: every line is cut to the
// terminal's width. Written with createElement, not JSX: Node runs the CLI's TypeScript
// sources directly (`pnpm naur`), and its type stripping does not read .tsx.
import { Box, Text, useApp, useInput } from 'ink';
import { createElement as h, type ReactNode, useEffect, useRef, useState } from 'react';
import type { DrillSession, EndSummary, Feedback, PlannedDrill } from '../drill/engine.ts';
import { RATING_NAMES, shownCode } from '../drill/engine.ts';
import { highlightLines, type Token, type TokenKind } from '../drill/highlight.ts';
import {
  clock,
  dueIn,
  duration,
  fit,
  percent,
  plural,
  signedPercent,
  streakText,
  TYPE_NAMES,
  untab,
  width,
  wrap,
} from './format.ts';

export interface AppProps {
  session: DrillSession;
  /** False for --no-color (or NO_COLOR): no colours at all, only text and symbols. */
  color: boolean;
  columns: number;
  rows: number;
  now(): Date;
  onDone(summary: EndSummary): void;
}

type Screen =
  | { kind: 'start' }
  | {
      kind: 'drill';
      planned: PlannedDrill;
      /** The line (spot the bug) or option under the cursor. */
      cursor: number;
      chosen: number[];
      /** The first code line shown, for drills whose cursor is on the options. */
      scroll: number;
      hint?: string;
      /** The explanation being typed (explain drills). */
      text: string;
      /** A status line: "Grading with Claude Code (CLI)…", or what went wrong. */
      status?: string | undefined;
    }
  | {
      kind: 'feedback';
      planned: PlannedDrill;
      feedback: Feedback;
      picked: number[];
      /** "Why this matters", from the AI layer after a wrong answer. */
      why?: string;
    }
  | { kind: 'end'; summary: EndSummary };

const SYNTAX: Record<TokenKind, string | undefined> = {
  plain: undefined,
  keyword: 'magenta',
  string: 'green',
  comment: 'gray',
  number: 'yellow',
  call: 'blue',
};

/** Colour props, or none at all without colour. */
function paint(color: boolean, value: string | undefined): { color?: string } {
  return color && value ? { color: value } : {};
}

const blank = () => h(Text, null, ' ');
const dim = (text: string) => h(Text, { dimColor: true }, text);

function rule(columns: number) {
  return dim('─'.repeat(columns));
}

/** One row with text on the left and the right, cut so the whole row fits. */
function row(options: {
  left: string;
  right?: string;
  columns: number;
  bold?: boolean;
  leftColor?: string;
  color: boolean;
}) {
  const { left, right = '', columns, bold = false, leftColor, color } = options;
  const r = fit(right, Math.max(0, columns - 4));
  const l = fit(left, Math.max(0, columns - width(r) - (r ? 2 : 0)));
  const gap = Math.max(0, columns - width(l) - width(r));
  return h(Text, null, h(Text, { bold, ...paint(color, leftColor) }, l), ' '.repeat(gap), dim(r));
}

/** Tokens cut to `columns` terminal columns, ending with "…" when cut. */
function cutTokens(tokens: readonly Token[], columns: number): Token[] {
  const total = tokens.reduce((n, t) => n + width(t.text), 0);
  if (total <= columns) return [...tokens];
  const out: Token[] = [];
  let used = 0;
  const limit = columns - 1;
  for (const t of tokens) {
    let take = '';
    for (const ch of t.text) {
      if (used + width(ch) > limit) break;
      take += ch;
      used += width(ch);
    }
    if (take) out.push({ ...t, text: take });
    if (take.length < t.text.length) break;
  }
  out.push({ text: '…', kind: 'plain' });
  return out;
}

/**
 * The code, at most `maxRows` rows tall. A function longer than that scrolls with the cursor
 * (spot the bug) or from `scroll` (Page Up and Page Down when the cursor is on the options),
 * with a "⋮" row above and below where lines are hidden (counted in maxRows).
 */
function codeView(
  planned: PlannedDrill,
  /** Index of the line under the cursor (spot the bug), or -1. */
  cursor: number,
  maxRows: number,
  columns: number,
  color: boolean,
  scroll = 0,
) {
  const code = shownCode(planned);
  const lines = code.lines.map(untab);
  const tokens = highlightLines(lines, planned.region.lang);
  const numberWidth = String(code.firstLine + lines.length - 1).length;
  const scrolls = lines.length > maxRows;
  const visible = scrolls ? Math.max(1, maxRows - 2) : lines.length;
  const wanted = cursor >= 0 ? cursor - Math.floor(visible / 2) : scroll;
  const top = Math.min(Math.max(0, wanted), Math.max(0, lines.length - visible));
  const more = (key: string) => h(Text, { key, dimColor: true }, `   ${'⋮'.padStart(numberWidth)}`);
  const codeWidth = columns - (numberWidth + 5);
  const rows = tokens.slice(top, top + visible).map((lineTokens, i) => {
    const index = top + i;
    const here = index === cursor;
    const number = String(code.firstLine + index).padStart(numberWidth);
    return h(
      Text,
      { key: number },
      h(Text, { bold: here, ...paint(color, here ? 'cyan' : undefined) }, here ? ' ▸ ' : '   '),
      h(Text, { dimColor: !here, bold: here }, number),
      '  ',
      ...cutTokens(lineTokens, codeWidth).map((t, j) =>
        h(
          Text,
          { key: j, dimColor: t.kind === 'comment' && !color, ...paint(color, SYNTAX[t.kind]) },
          t.text,
        ),
      ),
    );
  });
  // Both markers keep their rows while scrolling, so the screen height never changes.
  return h(
    Box,
    { flexDirection: 'column' },
    scrolls ? (top > 0 ? more('above') : h(Text, { key: 'above' }, ' ')) : null,
    ...rows,
    scrolls
      ? top + visible < lines.length
        ? more('below')
        : h(Text, { key: 'below' }, ' ')
      : null,
  );
}

function optionsOf(planned: PlannedDrill): string[] {
  const d = planned.drill;
  return d.type === 'spot-bug' || d.type === 'explain' ? [] : d.drill.prompt.options;
}

const choosesAll = (planned: PlannedDrill) =>
  planned.drill.type === 'call-path' && planned.drill.drill.prompt.mode === 'choose-all';

/** The lines Page Up and Page Down move the code by. */
const PAGE = 5;

function keyHelp(planned: PlannedDrill, codeScrolls: boolean): string {
  const scroll = codeScrolls && planned.drill.type !== 'spot-bug' ? '   pgup pgdn code' : '';
  if (planned.drill.type === 'explain') {
    return ` type your answer   enter submit${scroll}   tab hint   ctrl+s skip   esc quit`;
  }
  return choosesAll(planned)
    ? ` ↑↓ move   space choose   enter answer${scroll}   h hint   s skip   q quit`
    : ` ↑↓ move   enter answer${scroll}   h hint   s skip   q quit`;
}

function drillScreen(
  screen: Extract<Screen, { kind: 'drill' }>,
  session: DrillSession,
  columns: number,
  rows: number,
  color: boolean,
) {
  const { planned } = screen;
  const d = planned.drill;
  const r = planned.region;
  const options = optionsOf(planned);
  const note = d.type === 'spot-bug' ? d.drill.prompt.note : undefined;
  const call = d.type === 'predict-output' ? d.drill.prompt.call : undefined;
  // Everything below the code is wrapped, never cut: a cut call or option could not be read.
  const below: ReactNode[] = [];
  const lines = (texts: string[], props: Record<string, unknown> = {}) => {
    for (const text of texts) below.push(h(Text, { key: below.length, ...props }, text));
  };
  if (call) {
    const [first = '', ...rest] = wrap(call, columns - 7, '');
    below.push(h(Text, { key: 'call' }, dim(' Call  '), h(Text, { bold: true }, first)));
    lines(
      rest.map((l) => `       ${l}`),
      { bold: true },
    );
    below.push(h(Text, { key: 'gap' }, ' '));
  }
  lines(wrap(` ${d.drill.prompt.question}`, columns, ' '), { bold: true });
  if (note) lines(wrap(` ${note}`, columns, ' '), { dimColor: true });
  options.forEach((option, i) => {
    const here = i === screen.cursor;
    const mark = choosesAll(planned) ? (screen.chosen.includes(i) ? '[x]' : '[ ]') : `${i + 1}.`;
    const head = ` ${here ? '▸' : ' '} ${mark} `;
    lines(wrap(`${head}${option}`, columns, ' '.repeat(width(head))), {
      bold: here,
      ...paint(color, here ? 'cyan' : undefined),
    });
  });
  if (d.type === 'explain') {
    // The answer box: what has been typed so far, wrapped, with a cursor at the end.
    const typed = wrap(` › ${screen.text}▌`, columns, '   ');
    lines(typed, paint(color, 'cyan'));
    if (screen.text.trim() === '') {
      lines([' (2–5 sentences; at least a few words)'], { dimColor: true });
    }
  }
  if (screen.hint) lines(wrap(` Hint: ${screen.hint}`, columns, '       '), paint(color, 'yellow'));
  if (screen.status) lines(wrap(` ${screen.status}`, columns, ' '), { dimColor: true });
  below.push(h(Text, { key: 'space' }, ' '));
  // Header 2 rows, 2 rules, the text below, and one spare row so the frame never fills the
  // terminal (a full frame makes some terminals clear and flicker on every redraw). The key
  // help is measured at its longest, so the code never grows past its room.
  const helpRows = wrap(keyHelp(planned, true), columns, ' ').length;
  const codeRows = Math.max(3, rows - (4 + below.length + helpRows + 1));
  const codeScrolls = shownCode(planned).lines.length > codeRows;
  lines(wrap(keyHelp(planned, codeScrolls), columns, ' '), { dimColor: true });
  return h(
    Box,
    { flexDirection: 'column', width: columns },
    row({
      left: ` naur drill · ${session.position} of ${session.total} · ${clock(session.timeLeftMs())} left`,
      right: `${TYPE_NAMES[d.type]} `,
      columns,
      bold: true,
      color,
    }),
    row({
      left: ` ${r.file} › ${r.qualifiedName}`,
      right: `${r.state} ${Math.round(r.agentShare * 100)}%  w=${r.weight.toFixed(1)} `,
      columns,
      color,
    }),
    rule(columns),
    codeView(
      planned,
      d.type === 'spot-bug' ? screen.cursor : -1,
      codeRows,
      columns,
      color,
      screen.scroll,
    ),
    rule(columns),
    ...below,
  );
}

function feedbackScreen(
  screen: Extract<Screen, { kind: 'feedback' }>,
  session: DrillSession,
  columns: number,
  color: boolean,
  now: Date,
) {
  const { feedback, planned } = screen;
  const d = planned.drill;
  const title =
    feedback.outcome === 'correct'
      ? '✓ Right'
      : feedback.outcome === 'partial'
        ? '~ Partly right'
        : '✗ Not this time';
  const lines: [string, string][] = [];
  let headline = title;
  if (d.type === 'spot-bug') {
    const [from, to] = d.answer.changed;
    headline = `${title}: the bug is on ${from === to ? `line ${from}` : `lines ${from}–${to}`}`;
    lines.push([
      'was',
      d.answer.originalLines.map((l) => untab(l).trim()).join(' ⏎ ') || '(nothing)',
    ]);
    lines.push([
      'now',
      d.answer.mutatedLines.map((l) => untab(l).trim()).join(' ⏎ ') || '(line removed)',
    ]);
    lines.push(['', '']);
    lines.push(
      d.answer.caughtBy[0]
        ? ['Caught by', d.answer.caughtBy[0]]
        : ['Tests', 'none cover this function: the bug is not verified'],
    );
    if (screen.why) {
      lines.push(['', '']);
      lines.push(['Why', screen.why]);
    }
  } else if (d.type === 'explain') {
    const grade = feedback.grade;
    const score = grade?.score ?? 0;
    const words = ['✗ Not yet', '~ Partly there', '✓ Good', '✓ Excellent'][score];
    headline = `${words}: ${score} of 3`;
    if (grade) {
      if (grade.covered.length > 0) lines.push(['Covered', grade.covered.join('; ')]);
      if (grade.missed.length > 0) lines.push(['Missed', grade.missed.join('; ')]);
      lines.push(['', grade.feedback]);
    }
  } else if (d.type === 'predict-output') {
    const options = d.drill.prompt.options;
    lines.push(['Returns', options[d.answer.correct] as string]);
    const chose = screen.picked[0];
    if (feedback.outcome !== 'correct' && chose !== undefined) {
      lines.push(['You chose', options[chose] as string]);
    }
  } else {
    const options = d.drill.prompt.options;
    lines.push(['Answer', d.answer.correct.map((i) => options[i]).join(', ')]);
  }
  lines.push([
    'Rating',
    `${RATING_NAMES[feedback.rating]} (${duration(feedback.ms)}${feedback.usedHint ? ', hint used' : ''})`,
  ]);
  const outcomeColor =
    feedback.outcome === 'correct' ? 'green' : feedback.outcome === 'partial' ? 'yellow' : 'red';
  return h(
    Box,
    { flexDirection: 'column', width: columns },
    row({
      left: ` ${headline}`,
      right: `next review ${dueIn(feedback.nextDue, now)} `,
      columns,
      bold: true,
      leftColor: outcomeColor,
      color,
    }),
    rule(columns),
    ...lines.flatMap(([label, value], i) => {
      if (label === '' && value === '') return [h(Text, { key: i }, ' ')];
      // Code lines are cut (they must stay one line); prose wraps under its label.
      const isCode = label === 'was' || label === 'now';
      const parts = isCode ? [fit(value, columns - 13)] : wrap(value, columns - 13);
      const valueColor = label === 'was' ? 'green' : label === 'now' ? 'red' : undefined;
      return parts.map((part, j) =>
        h(
          Text,
          { key: `${i}:${j}` },
          dim(j === 0 ? `   ${label.padEnd(10)}` : ' '.repeat(13)),
          h(Text, paint(color, valueColor), part),
        ),
      );
    }),
    blank(),
    dim(session.over ? ' enter finish   q quit' : ' enter next   q quit'),
  );
}

function startScreen(session: DrillSession, columns: number, color: boolean) {
  const info = session.startInfo();
  const parts = [
    plural(info.drills, 'drill'),
    `about ${plural(info.minutes, 'minute')}`,
    streakText(info.streak),
  ];
  const mix = [
    info.due > 0 ? `${info.due} due for review` : '',
    info.fresh > 0 ? `${info.fresh} new from agent-written code` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return h(
    Box,
    { flexDirection: 'column', width: columns },
    h(
      Text,
      null,
      h(Text, { bold: true, ...paint(color, 'cyan') }, ' naur'),
      h(Text, { bold: true }, `  ${info.minutes}-minute session`),
    ),
    blank(),
    h(Text, null, fit(`   ${parts.join(' · ')}`, columns)),
    mix ? dim(fit(`   ${mix}`, columns)) : null,
    blank(),
    h(Text, null, dim('   Coverage now   '), h(Text, { bold: true }, percent(info.coverage))),
    blank(),
    dim(' enter start   q quit'),
  );
}

function endScreen(summary: EndSummary, columns: number, color: boolean) {
  const change =
    summary.todayChange === null ? '' : `   ${signedPercent(summary.todayChange)} today`;
  const drills = [
    `${summary.right} right`,
    summary.partial > 0 ? `${summary.partial} partly right` : '',
    `${summary.wrong} wrong`,
    `${summary.skipped} skipped`,
  ]
    .filter(Boolean)
    .join(' · ');
  const line = (label: string, value: string, valueColor?: string) =>
    h(
      Text,
      null,
      dim(`   ${label.padEnd(11)}`),
      h(Text, paint(color, valueColor), fit(value, columns - 14)),
    );
  return h(
    Box,
    { flexDirection: 'column', width: columns },
    h(
      Text,
      null,
      h(Text, { bold: true, ...paint(color, 'cyan') }, ' naur'),
      h(Text, { bold: true }, summary.completed ? '  session complete' : '  session saved'),
    ),
    blank(),
    line(
      'Coverage',
      `${percent(summary.coverageBefore)} → ${percent(summary.coverageAfter)}${change}`,
      (summary.todayChange ?? 0) > 0 ? 'green' : undefined,
    ),
    line('Streak', plural(summary.streak, 'day')),
    line('Drills', drills),
    line('Next', `${plural(summary.dueNextDay, 'drill')} due in the next day`),
    blank(),
    dim(' Share your progress: naur card'),
  );
}

export function App({ session, color, columns, rows, now, onDone }: AppProps): ReactNode {
  const { exit } = useApp();
  const [screen, setScreenState] = useState<Screen>({ kind: 'start' });
  const [, tick] = useState(0);
  // Several keys can arrive in one chunk (a held arrow key, a paste): ink calls the handler
  // once per key before React renders again. These refs always hold the latest state, so each
  // key builds on the one before it and two Enters never answer twice.
  const latest = useRef<Screen>(screen);
  const busy = useRef(false);
  /** The AI request under way, which Esc stops. */
  const pending = useRef<AbortController | undefined>(undefined);
  const setScreen = (next: Screen) => {
    latest.current = next;
    setScreenState(next);
  };

  // The time left in the header counts down.
  useEffect(() => {
    if (screen.kind !== 'drill') return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [screen.kind]);

  useInput((input, key) => {
    // Esc stops an AI request (grading, a hint) that is taking too long.
    if (pending.current) {
      if (key.escape) pending.current.abort();
      return;
    }
    if (busy.current) return;
    // Saving runs in the background; keys wait until it is done. A failed save (a full disk)
    // ends the UI with the error, so the terminal is restored and the lock released.
    const run = (work: () => Promise<void>) => {
      busy.current = true;
      work()
        .catch((error: unknown) => exit(error instanceof Error ? error : new Error(String(error))))
        .finally(() => {
          busy.current = false;
        });
    };
    // The next drill shows at once, so keys later in the same chunk apply to it.
    const nextDrill = () => {
      const planned = session.current();
      if (planned)
        setScreen({ kind: 'drill', planned, cursor: 0, chosen: [], scroll: 0, text: '' });
      else run(async () => setScreen({ kind: 'end', summary: await session.finish(true) }));
    };
    const current = latest.current;
    // While an explanation is being typed, every printable key is text: only Esc and Ctrl+C quit.
    const typing = current.kind === 'drill' && current.planned.drill.type === 'explain';
    const quit = (input === 'q' && !typing) || key.escape || (key.ctrl && input === 'c');
    if (current.kind === 'end') {
      if (key.return || quit) {
        busy.current = true;
        onDone(current.summary);
        exit();
      }
      return;
    }
    if (quit) {
      run(async () => setScreen({ kind: 'end', summary: await session.finish(session.over) }));
      return;
    }
    if (current.kind === 'start' || current.kind === 'feedback') {
      if (key.return) nextDrill();
      return;
    }
    const { planned } = current;
    const d = planned.drill;
    const count = d.type === 'spot-bug' ? d.drill.prompt.lines.length : optionsOf(planned).length;
    const update = (change: Partial<typeof current>) => setScreen({ ...current, ...change });
    const toggle = (i: number) =>
      current.chosen.includes(i) ? current.chosen.filter((c) => c !== i) : [...current.chosen, i];
    // A hint from the AI layer when it is on (it may take a moment), else the structural one.
    const askHint = () => {
      if (!session.aiLabel) {
        update({ hint: session.hint() });
        return;
      }
      update({ status: 'Thinking of a hint… (Esc stops)' });
      const controller = new AbortController();
      pending.current = controller;
      run(async () => {
        // Stopped or failed, the structural hint is shown instead.
        const hint = await session.smartHint(controller.signal).finally(() => {
          pending.current = undefined;
        });
        const now = latest.current;
        if (now.kind === 'drill' && now.planned === planned) {
          setScreen({ ...now, hint, status: undefined });
        }
      });
    };
    if (d.type === 'explain') {
      if (key.return) {
        const text = current.text;
        if (text.trim().split(/\s+/).length < 3) {
          update({ status: 'Write a few more words first (2–5 sentences).' });
          return;
        }
        update({ status: `Grading with ${session.aiLabel ?? 'the AI'}… (Esc stops)` });
        busy.current = true;
        const controller = new AbortController();
        pending.current = controller;
        session
          .answerExplain(text, controller.signal)
          .then((feedback) => setScreen({ kind: 'feedback', planned, feedback, picked: [] }))
          // A failed grading (the AI tool is not logged in, a timeout) keeps the text to retry.
          .catch((error: unknown) => {
            const now = latest.current;
            if (now.kind === 'drill') {
              setScreen({
                ...now,
                status: `Not graded: ${error instanceof Error ? error.message : String(error)}`,
              });
            }
          })
          .finally(() => {
            pending.current = undefined;
            busy.current = false;
          });
      } else if (key.tab) askHint();
      else if (key.ctrl && input === 's') {
        session.skip();
        nextDrill();
      } else if (key.backspace || key.delete) {
        update({ text: [...current.text].slice(0, -1).join(''), status: undefined });
      } else if (key.pageDown || key.pageUp) {
        const last = Math.max(0, shownCode(planned).lines.length - 1);
        const step = key.pageDown ? PAGE : -PAGE;
        update({ scroll: Math.min(last, Math.max(0, current.scroll + step)) });
      } else if (
        input &&
        !key.ctrl &&
        !key.meta &&
        [...input].every((ch) => ch >= ' ' && ch !== '\u007F')
      ) {
        update({ text: (current.text + input).slice(0, 2000), status: undefined });
      } else if (input.length > 1 && !key.ctrl && !key.meta) {
        // A pasted paragraph: its line breaks and tabs become spaces, other control keys go.
        const pasted = [...input.replace(/[\r\n\t]+/g, ' ')]
          .filter((ch) => ch >= ' ' && ch !== '\u007F')
          .join('');
        if (pasted) update({ text: (current.text + pasted).slice(0, 2000), status: undefined });
      }
      return;
    }
    if (key.upArrow) update({ cursor: (current.cursor - 1 + count) % count });
    else if (key.downArrow) update({ cursor: (current.cursor + 1) % count });
    else if (key.pageDown || key.pageUp) {
      // Options drills keep the cursor on the options: these keys move the code instead.
      const last = Math.max(0, shownCode(planned).lines.length - 1);
      const step = key.pageDown ? PAGE : -PAGE;
      if (d.type === 'spot-bug') {
        update({ cursor: Math.min(last, Math.max(0, current.cursor + step)) });
      } else update({ scroll: Math.min(last, Math.max(0, current.scroll + step)) });
    } else if (input === 'h') askHint();
    else if (input === 's') {
      session.skip();
      nextDrill();
    } else if (d.type !== 'spot-bug' && /^[1-9]$/.test(input) && Number(input) <= count) {
      const i = Number(input) - 1;
      update({ cursor: i, ...(choosesAll(planned) ? { chosen: toggle(i) } : {}) });
    } else if (input === ' ' && choosesAll(planned)) {
      update({ chosen: toggle(current.cursor) });
    } else if (key.return) {
      const picked =
        d.type === 'spot-bug'
          ? []
          : choosesAll(planned)
            ? [...current.chosen].sort((a, b) => a - b)
            : [current.cursor];
      const answer =
        d.type === 'spot-bug'
          ? { line: d.drill.prompt.firstLine + current.cursor }
          : { choices: picked };
      run(async () => {
        const feedback = await session.answer(answer);
        setScreen({ kind: 'feedback', planned, feedback, picked });
        // After a wrong answer, the AI layer adds why the bug matters (when it is on).
        if (feedback.outcome === 'wrong' && session.aiLabel) {
          void session.whyItMatters(planned).then((why) => {
            const now = latest.current;
            if (why && now.kind === 'feedback' && now.planned === planned) {
              setScreen({ ...now, why });
            }
          });
        }
      });
    }
  });

  if (screen.kind === 'start') return startScreen(session, columns, color);
  if (screen.kind === 'drill') return drillScreen(screen, session, columns, rows, color);
  if (screen.kind === 'feedback') return feedbackScreen(screen, session, columns, color, now());
  return endScreen(screen.summary, columns, color);
}
