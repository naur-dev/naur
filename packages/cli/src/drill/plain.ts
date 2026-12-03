// --plain (spec section 15.2): the drill session as plain lines for screen readers and simple
// terminals. Nothing is redrawn, no box drawing or symbols carry meaning, and every answer
// is typed: a line number, or option numbers. It drives the same engine as the ink UI.
import { createInterface } from 'node:readline';
import type { Writable } from 'node:stream';
import {
  clock,
  dueIn,
  percent,
  plural,
  signedPercent,
  streakText,
  TYPE_NAMES,
  untab,
} from '../ui/format.ts';
import {
  type DrillSession,
  type EndSummary,
  type Feedback,
  RATING_NAMES,
  shownCode,
} from './engine.ts';

/** Seconds as words: "3 minutes 12 seconds". */
function spoken(ms: number): string {
  const [m, s] = clock(ms).split(':').map(Number) as [number, number];
  return [m > 0 ? plural(m, 'minute') : '', s > 0 || m === 0 ? plural(s, 'second') : '']
    .filter(Boolean)
    .join(' ');
}

export async function runPlain(
  session: DrillSession,
  input: NodeJS.ReadableStream,
  output: Writable,
  now: () => Date,
): Promise<EndSummary> {
  const rl = createInterface({ input, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const say = (text = '') => output.write(`${text}\n`);
  /** The next typed line, trimmed; "q" when input ends. */
  const askRaw = async (prompt: string): Promise<string> => {
    output.write(`${prompt}\n> `);
    const next = await lines.next();
    if (next.done) {
      say();
      return 'q';
    }
    return String(next.value).trim();
  };
  /** The same, lower-cased: for commands and numbers. */
  const ask = async (prompt: string): Promise<string> => (await askRaw(prompt)).toLowerCase();
  try {
    const info = session.startInfo();
    say(`naur, ${info.minutes}-minute session.`);
    say(
      `${plural(info.drills, 'drill')}, about ${plural(info.minutes, 'minute')}, ` +
        `${streakText(info.streak)}. Coverage now ${percent(info.coverage)}.`,
    );
    if ((await ask('Press Enter to start, or type q to quit.')) === 'q') {
      return await end(session, say, false);
    }
    for (;;) {
      const planned = session.current();
      if (!planned) return await end(session, say, true);
      const d = planned.drill;
      const r = planned.region;
      say();
      say(
        `Drill ${session.position} of ${session.total}, ${TYPE_NAMES[d.type]}. ` +
          `${spoken(session.timeLeftMs())} left.`,
      );
      say(`File ${r.file}, function ${r.qualifiedName}.`);
      const code = shownCode(planned);
      say('Code:');
      code.lines.forEach((line, i) => {
        say(`${code.firstLine + i}: ${untab(line)}`);
      });
      if (d.type === 'predict-output') say(`Call: ${d.drill.prompt.call}`);
      say(d.drill.prompt.question);
      if (d.type === 'spot-bug' && d.drill.prompt.note) say(d.drill.prompt.note);
      if (d.type === 'explain') {
        // The explanation is typed on one line; the AI layer grades it (section 10.4).
        for (;;) {
          const text = await askRaw(
            'Type your explanation on one line, or h for a hint, s to skip, q to quit.',
          );
          const command = text.toLowerCase();
          if (command === 'q') return await end(session, say, session.over);
          if (command === 's') {
            session.skip();
            say('Skipped.');
            break;
          }
          if (command === 'h') {
            say(`Hint: ${await session.smartHint()}`);
            continue;
          }
          if (text.split(/\s+/).length < 3) {
            say('Write a few more words first: 2 to 5 sentences.');
            continue;
          }
          say(`Grading with ${session.aiLabel ?? 'the AI'}…`);
          let feedback: Feedback;
          try {
            feedback = await session.answerExplain(text);
          } catch (error) {
            say(`Not graded: ${error instanceof Error ? error.message : String(error)}`);
            continue;
          }
          const grade = feedback.grade;
          say(`Score: ${grade?.score ?? 0} of 3.`);
          if (grade?.covered.length) say(`Covered: ${grade.covered.join('; ')}.`);
          if (grade?.missed.length) say(`Missed: ${grade.missed.join('; ')}.`);
          if (grade) say(grade.feedback);
          say(
            `Rating: ${RATING_NAMES[feedback.rating]}, ${spoken(feedback.ms)}` +
              `${feedback.usedHint ? ', hint used' : ''}. Next review ${dueIn(feedback.nextDue, now())}.`,
          );
          if (
            (await ask(
              session.over ? 'Press Enter to finish.' : 'Press Enter for the next drill.',
            )) === 'q'
          ) {
            return await end(session, say, session.over);
          }
          break;
        }
        continue;
      }
      const options = d.type === 'spot-bug' ? [] : d.drill.prompt.options;
      options.forEach((o, i) => {
        say(`${i + 1}. ${o}`);
      });
      const first = code.firstLine;
      const last = first + code.lines.length - 1;
      const many = d.type === 'call-path' && d.drill.prompt.mode === 'choose-all';
      const instruction =
        d.type === 'spot-bug'
          ? `Type a line number from ${first} to ${last}`
          : many
            ? 'Type every option number that applies, separated by spaces'
            : `Type an option number from 1 to ${options.length}`;
      let answered = false;
      while (!answered) {
        const typed = await ask(`${instruction}, h for a hint, s to skip, q to quit.`);
        if (typed === 'q') return await end(session, say, session.over);
        if (typed === 's') {
          session.skip();
          say('Skipped.');
          break;
        }
        if (typed === 'h') {
          say(`Hint: ${await session.smartHint()}`);
          continue;
        }
        const numbers = typed
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number);
        const valid =
          numbers.length > 0 &&
          numbers.every((n) => Number.isInteger(n)) &&
          (d.type === 'spot-bug'
            ? numbers.length === 1 &&
              numbers[0] !== undefined &&
              numbers[0] >= first &&
              numbers[0] <= last
            : numbers.every((n) => n >= 1 && n <= options.length) &&
              (many || numbers.length === 1));
        if (!valid) {
          say('That is not one of the choices.');
          continue;
        }
        const feedback = await session.answer(
          d.type === 'spot-bug'
            ? { line: numbers[0] as number }
            : { choices: [...new Set(numbers.map((n) => n - 1))].sort((a, b) => a - b) },
        );
        answered = true;
        const verdict =
          feedback.outcome === 'correct'
            ? 'Right.'
            : feedback.outcome === 'partial'
              ? 'Partly right.'
              : 'Not this time.';
        if (d.type === 'spot-bug') {
          const [from, to] = d.answer.changed;
          say(
            `${verdict} The bug is on ${from === to ? `line ${from}` : `lines ${from} to ${to}`}.`,
          );
          say(
            `Was: ${d.answer.originalLines.map((l) => untab(l).trim()).join(' / ') || 'nothing'}`,
          );
          say(
            `Now: ${d.answer.mutatedLines.map((l) => untab(l).trim()).join(' / ') || 'the line was removed'}`,
          );
          say(
            d.answer.caughtBy[0]
              ? `Caught by: ${d.answer.caughtBy[0]}`
              : 'No test covers this function, so the bug is not verified.',
          );
          if (feedback.outcome === 'wrong') {
            const why = await session.whyItMatters(planned);
            if (why) say(`Why it matters: ${why}`);
          }
        } else if (d.type === 'predict-output') {
          say(`${verdict} It returns ${d.drill.prompt.options[d.answer.correct]}.`);
        } else {
          say(`${verdict} The answer is ${d.answer.correct.map((i) => options[i]).join(', ')}.`);
        }
        say(
          `Rating: ${RATING_NAMES[feedback.rating]}, ${spoken(feedback.ms)}` +
            `${feedback.usedHint ? ', hint used' : ''}. Next review ${dueIn(feedback.nextDue, now())}.`,
        );
        if (
          (await ask(
            session.over ? 'Press Enter to finish.' : 'Press Enter for the next drill.',
          )) === 'q'
        )
          return await end(session, say, session.over);
      }
    }
  } finally {
    rl.close();
  }
}

async function end(
  session: DrillSession,
  say: (text?: string) => void,
  completed: boolean,
): Promise<EndSummary> {
  const s = await session.finish(completed);
  say();
  say(completed ? 'Session complete.' : 'Session saved.');
  say(
    `Coverage ${percent(s.coverageBefore)} before, ${percent(s.coverageAfter)} now` +
      `${s.todayChange === null ? '' : `, ${signedPercent(s.todayChange).replace('−', 'minus ')} today`}.`,
  );
  say(`Streak: ${s.streak === 0 ? 'none yet' : plural(s.streak, 'day')}.`);
  say(
    `${s.right} right, ${s.partial > 0 ? `${s.partial} partly right, ` : ''}${s.wrong} wrong, ${s.skipped} skipped.`,
  );
  say(`${plural(s.dueNextDay, 'drill')} due in the next day.`);
  say('Share your progress: naur card');
  return s;
}
