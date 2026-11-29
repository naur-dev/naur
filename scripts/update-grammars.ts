// Downloads the pinned tree-sitter grammar packages from npm, copies only their prebuilt
// .wasm files into packages/lang-*/grammar/, and writes grammar/manifest.json with SHA-256
// checksums that the loader verifies at runtime (spec section 7, Phase 1).
//
// The grammar npm packages also contain native Node bindings, so naur never depends on them;
// only the .wasm files are shipped (CLAUDE.md rule 7).
//
// Usage: pnpm grammars:update   (needs network; commit the result)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

interface GrammarPin {
  readonly lang: string;
  readonly npmPackage: string;
  readonly version: string;
  readonly files: readonly string[];
}

/** Pinned grammar versions. Change a version here, run the script, commit the result. */
const PINS: readonly GrammarPin[] = [
  {
    lang: 'ts',
    npmPackage: 'tree-sitter-typescript',
    version: '0.23.2',
    files: ['tree-sitter-typescript.wasm', 'tree-sitter-tsx.wasm'],
  },
  {
    lang: 'js',
    npmPackage: 'tree-sitter-javascript',
    version: '0.25.0',
    files: ['tree-sitter-javascript.wasm'],
  },
  {
    lang: 'python',
    npmPackage: 'tree-sitter-python',
    version: '0.25.0',
    files: ['tree-sitter-python.wasm'],
  },
  {
    lang: 'rust',
    npmPackage: 'tree-sitter-rust',
    version: '0.24.0',
    files: ['tree-sitter-rust.wasm'],
  },
  { lang: 'go', npmPackage: 'tree-sitter-go', version: '0.25.0', files: ['tree-sitter-go.wasm'] },
  {
    lang: 'java',
    npmPackage: 'tree-sitter-java',
    version: '0.23.5',
    files: ['tree-sitter-java.wasm'],
  },
  {
    lang: 'csharp',
    npmPackage: 'tree-sitter-c-sharp',
    version: '0.24.0',
    files: ['tree-sitter-c_sharp.wasm'],
  },
];

const root = resolve(import.meta.dirname, '..');
const npmCli = [
  join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
].find((candidate) => existsSync(candidate));
if (!npmCli) throw new Error(`npm-cli.js not found next to ${process.execPath}`);

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

for (const pin of PINS) {
  const work = mkdtempSync(join(tmpdir(), 'naur-grammar-'));
  try {
    const spec = `${pin.npmPackage}@${pin.version}`;
    const packed = JSON.parse(
      execFileSync(process.execPath, [npmCli, 'pack', spec, '--json', '--pack-destination', work], {
        encoding: 'utf8',
      }),
    ) as { filename: string; integrity: string }[];
    const tarball = packed[0];
    if (!tarball) throw new Error(`npm pack ${spec} returned nothing`);
    execFileSync('tar', ['-xzf', tarball.filename], { cwd: work });

    // Check every pinned file before touching the package, so a failed run leaves the
    // existing grammars in place.
    for (const file of pin.files) {
      if (!existsSync(join(work, 'package', file))) {
        const found = readdirSync(join(work, 'package')).filter((f) => f.endsWith('.wasm'));
        throw new Error(`${spec} has no ${file} (found: ${found.join(', ') || 'none'})`);
      }
    }
    const outDir = join(root, 'packages', `lang-${pin.lang}`, 'grammar');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    const grammars = pin.files.map((file) => {
      const from = join(work, 'package', file);
      copyFileSync(from, join(outDir, file));
      return { file, sha256: sha256(readFileSync(from)) };
    });
    const license = join(work, 'package', 'LICENSE');
    if (existsSync(license)) copyFileSync(license, join(outDir, 'LICENSE'));

    const manifest = {
      schemaVersion: 1,
      npmPackage: pin.npmPackage,
      version: pin.version,
      npmIntegrity: tarball.integrity,
      grammars,
    };
    writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`lang-${pin.lang}: ${spec} -> ${grammars.map((g) => g.file).join(', ')}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
