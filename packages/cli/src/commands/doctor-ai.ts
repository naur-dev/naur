// naur doctor --ai (spec sections 14 and 17): the AI layer's state, the engines this machine
// can use (APIs, Ollama, installed AI CLIs), the one-time consent, and the local audit log of
// what was sent. With the AI layer off nothing is sent or started, and Ollama is not asked.
import {
  type AuditRecord,
  chooseEngine,
  type DetectedEngine,
  destinationOf,
  detectEngines,
  type Fetch,
  hasConsent,
  readAudit,
} from '@naur/ai';
import type { NaurConfig } from '@naur/core';
import { platformEnv } from '../ai/context.ts';

export interface AiDoctorReport {
  schemaVersion: 1;
  enabled: boolean;
  provider: NaurConfig['ai']['provider'];
  /** The engine requests would go to now, or null when none is available. */
  engine: { id: string; label: string; destination: string } | null;
  /** Why no engine can be used, and what to set up (null when one can). */
  engineProblem: string | null;
  sendCode: boolean;
  consent: boolean;
  engines: DetectedEngine[];
  /** The last 30 days of the audit log: counts and sizes, never content. */
  requests: {
    total: number;
    failed: number;
    bytesSent: number;
    byPurpose: Record<string, number>;
    last: AuditRecord | null;
  };
}

export async function aiDoctorReport(
  config: NaurConfig,
  env: Record<string, string | undefined>,
  dataDir: string,
  now: Date,
  fetchImpl?: Fetch,
): Promise<AiDoctorReport> {
  // Ollama is asked over localhost only while the AI layer is on (section 13, rule 1).
  const engines = await detectEngines(config.ai, platformEnv(env), {
    probeOllama: config.ai.enabled,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  // Choosing an engine only builds it: nothing is started or sent.
  const chosen = await chooseEngine(config.ai, engines, {
    env,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  }).then(
    (engine) => ({ engine, problem: null }),
    (error: unknown) => ({
      engine: undefined,
      problem: error instanceof Error ? error.message : String(error),
    }),
  );
  const since = now.getTime() - 30 * 86_400_000;
  const recent = (await readAudit(dataDir)).filter((r) => Date.parse(r.at) >= since);
  const byPurpose: Record<string, number> = {};
  for (const r of recent) byPurpose[r.purpose] = (byPurpose[r.purpose] ?? 0) + 1;
  return {
    schemaVersion: 1,
    enabled: config.ai.enabled,
    provider: config.ai.provider,
    engine: chosen.engine
      ? {
          id: chosen.engine.id,
          label: chosen.engine.label,
          destination: destinationOf(chosen.engine),
        }
      : null,
    engineProblem: chosen.problem,
    sendCode: config.ai.send_code,
    consent: chosen.engine ? await hasConsent(dataDir, chosen.engine) : false,
    engines,
    requests: {
      total: recent.length,
      failed: recent.filter((r) => !r.ok).length,
      bytesSent: recent.reduce((s, r) => s + r.bytesSent, 0),
      byPurpose,
      last: recent.at(-1) ?? null,
    },
  };
}

const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

export function renderAiDoctor(r: AiDoctorReport): string {
  const out: string[] = ['naur doctor --ai', ''];
  const row = (label: string, value: string) => out.push(`  ${label.padEnd(25)}${value}`);
  row('AI layer', r.enabled ? 'on' : 'off (default)');
  row(
    'Engine',
    r.engine
      ? `${r.provider === 'auto' ? 'auto → ' : ''}${r.engine.label}, sends to ${r.engine.destination}`
      : `${r.provider}: none available`,
  );
  if (r.engineProblem) row('', r.engineProblem);
  row('Send code', r.sendCode ? 'yes' : 'no');
  row('Confirmed for repo', r.consent ? 'yes' : 'not yet (asked the first time)');
  out.push('', '  Engines on this machine');
  for (const e of r.engines) {
    row(
      `  ${e.label}`,
      e.available
        ? `${e.where ?? 'ready'}${e.note ? `  (${e.note})` : ''}`
        : (e.note ?? 'not available'),
    );
  }
  out.push('', '  Requests sent, last 30 days (sizes only, never content)');
  if (r.requests.total === 0) row('  total', 'none');
  else {
    const purposes = Object.entries(r.requests.byPurpose)
      .map(([p, n]) => `${p} ${n}`)
      .join(', ');
    row(
      '  total',
      `${r.requests.total} (${purposes}), ${kb(r.requests.bytesSent)} sent, ${r.requests.failed} failed`,
    );
    const last = r.requests.last;
    if (last)
      row(
        '  last',
        `${last.at}  ${last.engine}  ${last.purpose}  ${kb(last.bytesSent)}  ${last.ok ? 'ok' : 'failed'}`,
      );
  }
  if (!r.enabled) {
    out.push(
      '',
      '  To turn it on:  naur config set ai.enabled true',
      '                  naur config set ai.send_code true',
      '  Optional:       naur config set ai.provider <engine>   (default: auto)',
    );
  }
  return `${out.join('\n')}\n`;
}
