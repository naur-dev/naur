import { z } from 'zod';
import type { GrammarSource } from './grammar.ts';

/** grammar/manifest.json written by scripts/update-grammars.ts. */
export const GrammarManifestSchema = z.object({
  schemaVersion: z.literal(1),
  npmPackage: z.string().min(1),
  version: z.string().min(1),
  npmIntegrity: z.string().min(1),
  grammars: z
    .array(
      z.object({
        file: z.string().regex(/^[\w.-]+\.wasm$/),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1),
});

export type GrammarManifest = z.infer<typeof GrammarManifestSchema>;

/**
 * Turns a parsed manifest into grammar sources. `read` loads a file from the same grammar
 * folder; it is injected so that core does no I/O.
 */
export function grammarSourcesFromManifest(
  manifest: unknown,
  read: (file: string) => Promise<Uint8Array>,
): GrammarSource[] {
  const parsed = GrammarManifestSchema.parse(manifest);
  return parsed.grammars.map((g) => ({ file: g.file, sha256: g.sha256, read: () => read(g.file) }));
}
