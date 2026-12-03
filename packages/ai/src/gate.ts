// The privacy gate and the audit log (spec sections 13 and 17).
//   - Nothing is sent while [ai].enabled is false.
//   - Code is sent only with [ai].send_code = true, and the first time per repository the
//     user confirms it (also for Ollama, which keeps everything on the machine).
//   - Every request is logged locally: time, engine, model, purpose and byte counts, never the
//     content, so naur doctor --ai can show what left the machine.
// Both files live in the personal data folder, never in the repository.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NaurConfig } from '@naur/core';
import { z } from 'zod';
import {
  AiDisabledError,
  type AiEngine,
  AiError,
  type AiPurpose,
  type AiRequest,
  type AiResponse,
} from './types.ts';

export const CONSENT_FILE = 'ai-consent.json';
export const AUDIT_FILE = 'ai-requests.jsonl';

const ConsentSchema = z.strictObject({
  schemaVersion: z.literal(1),
  /** When the user confirmed that code may be sent, to which engine and where it goes. */
  confirmedAt: z.iso.datetime({ offset: true }),
  engine: z.string(),
  destination: z.string().optional(),
});

/** Where an engine sends code, in words for the consent question. */
export function destinationOf(engine: AiEngine): string {
  return engine.destination ?? (engine.kind === 'local' ? 'this machine' : engine.label);
}

export const AuditRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  at: z.iso.datetime({ offset: true }),
  engine: z.string(),
  model: z.string(),
  purpose: z.enum(['explain-rubric', 'explain-grade', 'hint', 'why', 'explain']),
  bytesSent: z.int().nonnegative(),
  bytesReceived: z.int().nonnegative(),
  ok: z.boolean(),
});
export type AuditRecord = z.infer<typeof AuditRecordSchema>;

/**
 * True once the user has confirmed sending code from this repository to this engine and this
 * destination. Another engine, or the same one pointed somewhere else, asks again.
 */
export async function hasConsent(dataDir: string, engine: AiEngine): Promise<boolean> {
  try {
    const parsed = ConsentSchema.safeParse(
      JSON.parse(await readFile(join(dataDir, CONSENT_FILE), 'utf8')),
    );
    return (
      parsed.success &&
      parsed.data.engine === engine.id &&
      parsed.data.destination === destinationOf(engine)
    );
  } catch {
    return false;
  }
}

export async function recordConsent(dataDir: string, engine: AiEngine, now: Date): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const record = {
    schemaVersion: 1,
    confirmedAt: now.toISOString(),
    engine: engine.id,
    destination: destinationOf(engine),
  };
  await writeFile(join(dataDir, CONSENT_FILE), `${JSON.stringify(record)}\n`, 'utf8');
}

/** Every audit record that can be read (unreadable lines are skipped). */
export async function readAudit(dataDir: string): Promise<AuditRecord[]> {
  let text: string;
  try {
    text = await readFile(join(dataDir, AUDIT_FILE), 'utf8');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .flatMap((line) => {
      try {
        const parsed = AuditRecordSchema.safeParse(JSON.parse(line));
        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });
}

export interface GateOptions {
  config: NaurConfig['ai'];
  engine: AiEngine;
  /** The personal data folder of this repository (consent and audit log). */
  dataDir: string;
  now: () => Date;
  /**
   * Asks the user once per repository; undefined when nobody can answer (not a terminal),
   * and then sending fails with instructions.
   */
  confirm?: (question: string) => Promise<boolean>;
  /** Told when the audit log cannot be written (the request itself goes on). */
  warn?: (message: string) => void;
}

/** The one-time question, naming the engine and where the code goes. */
export function consentQuestion(engine: AiEngine): string {
  const where =
    engine.kind === 'local'
      ? `to ${engine.label} on this machine (it stays here)`
      : engine.kind === 'cli'
        ? `to ${engine.label}, which sends it to ${destinationOf(engine)}`
        : `to the ${engine.label} at ${destinationOf(engine)}`;
  return `naur will send code from this repository ${where}. Allow this now and from now on? [y/N] `;
}

/** An engine wrapped in the gate and the audit log: the only way naur sends anything. */
export function guarded(options: GateOptions): {
  engine: AiEngine;
  ask(
    purpose: AiPurpose,
    request: Omit<AiRequest, 'purpose'>,
    signal?: AbortSignal,
  ): Promise<AiResponse>;
} {
  const { config, engine, dataDir } = options;
  return {
    engine,
    async ask(purpose, request, signal) {
      if (!config.enabled) {
        throw new AiDisabledError(
          'The AI layer is off. Turn it on with: naur config set ai.enabled true (and ai.send_code true).',
        );
      }
      if (!config.send_code) {
        throw new AiError(
          "AI requests include the function's code, and [ai].send_code is false, so nothing was sent. " +
            'Allow it with: naur config set ai.send_code true',
        );
      }
      if (!(await hasConsent(dataDir, engine))) {
        if (!options.confirm) {
          throw new AiError(
            `Sending code needs a one-time confirmation in a terminal. Run "naur explain <region>" in your terminal once to confirm.`,
          );
        }
        if (!(await options.confirm(consentQuestion(engine)))) {
          throw new AiError('Not sent: you did not confirm.');
        }
        await recordConsent(dataDir, engine, options.now());
      }
      const full: AiRequest = { purpose, ...request };
      const bytesSent = Buffer.byteLength(full.system) + Buffer.byteLength(full.prompt);
      const log = async (ok: boolean, bytesReceived: number, model: string) => {
        const record: AuditRecord = {
          schemaVersion: 1,
          at: options.now().toISOString(),
          engine: engine.id,
          model,
          purpose,
          bytesSent,
          bytesReceived,
          ok,
        };
        // A full disk must not turn a good answer into an error, nor hide the real one.
        try {
          await mkdir(dataDir, { recursive: true });
          await appendFile(join(dataDir, AUDIT_FILE), `${JSON.stringify(record)}\n`, 'utf8');
        } catch (error) {
          options.warn?.(`Could not write the AI request log: ${String(error)}`);
        }
      };
      try {
        const response = await engine.complete(full, signal);
        await log(
          true,
          Buffer.byteLength(response.text),
          response.model || engine.model || 'default',
        );
        return response;
      } catch (error) {
        await log(false, 0, engine.model || 'default');
        throw error;
      }
    },
  };
}
