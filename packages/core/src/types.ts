// Core types: the contract between packages (spec section 5.3).
// Fields beyond section 5.3 are marked "naur extension" and explained where they are declared.
import type { Node } from 'web-tree-sitter';

export type LangId = 'ts' | 'js' | 'python' | 'rust' | 'go' | 'java' | 'csharp';

export type AgentId =
  | 'claude-code'
  | 'codex'
  | 'cursor'
  | 'gemini-cli'
  | 'opencode'
  | 'copilot'
  | 'devin'
  | 'jules'
  | 'unknown-agent';

export type Confidence = 'high' | 'medium' | 'low';

export type RegionKind = 'function' | 'method' | 'constructor';

export interface Region {
  /**
   * Stable: sha1(file + qualifiedName + ordinal), joined with NUL separators. For languages
   * with overloads the ordinal is "signature:n", so reordering overloads keeps their IDs.
   */
  id: string;
  /** Repo-relative, POSIX separators. */
  file: string;
  lang: LangId;
  kind: RegionKind;
  name: string;
  /** For example "UserService.create". */
  qualifiedName: string;
  /** 1-based, inclusive. */
  startLine: number;
  /** 1-based, inclusive. */
  endLine: number;
  /** sha1 of the normalised body (see normaliseBody). */
  contentHash: string;
  /** Non-blank lines, not counting leading decorators. */
  loc: number;
}

export interface LineLabel {
  line: number;
  author: 'agent' | 'human';
  agent?: AgentId;
  confidence: Confidence;
  source: 'session-log' | 'trailer' | 'bot-author' | 'manual' | 'default';
}

export interface RegionAttribution {
  regionId: string;
  /** 0..1 */
  agentShare: number;
  state: 'agent' | 'human' | 'mixed';
  confidence: Confidence;
  agents: AgentId[];
}

export interface RiskFactors {
  loc: number;
  churn90d: number;
  fanIn: number;
  testGap: number;
}

/** Produced by every agent adapter. */
export interface WriteEvent {
  agent: AgentId;
  sessionId: string;
  /** ISO 8601 */
  timestamp: string;
  /** Absolute or repo-relative. */
  file: string;
  kind: 'write' | 'edit' | 'patch';
  /** Normalised lines the agent introduced. */
  addedLines: string[];
  /**
   * naur extension: the text around the change, so a fingerprint can include each added line's
   * neighbours (spec section 6.3, step 3) even when the change itself is a few lines. `lines` is
   * the file after the change (`complete: true`) or a hunk of it; `added` holds the 0-based
   * indexes of the lines the agent introduced. Without it, addedLines are their own context.
   */
  context?: { lines: string[]; added: number[]; complete: boolean };
  /**
   * naur extension: for tools that store hashes of the lines they wrote instead of the text
   * (Cursor's ai-code-tracking), the hashes and the scheme that makes them.
   */
  lineHashes?: { scheme: 'cursor-murmur3'; hashes: string[] };
}

/** naur extension: a problem in a log that was skipped (a malformed or truncated line). */
export interface LogWarning {
  file: string;
  /** 1-based line in the log, when the problem is one line. */
  line?: number;
  message: string;
}

/** What a drill shows the user. Filled in by the drill phases (7, 8, 10). */
export interface DrillPrompt {
  question: string;
}

export interface Drill {
  id: string;
  type: 'spot-bug' | 'call-path' | 'predict-output' | 'explain';
  regionId: string;
  /** For example: the mutant was killed by a test. */
  verified: boolean;
  /** What the UI shows. The answer key is held in memory only and never serialised to disk. */
  prompt: DrillPrompt;
}

export interface Review {
  regionId: string;
  drillType: Drill['type'];
  operator?: string;
  correct: boolean;
  usedHint: boolean;
  ms: number;
  /** Again, Hard, Good, Easy */
  rating: 1 | 2 | 3 | 4;
  subjective: boolean;
  at: string;
}

/** A mutation operator (spec section 10.1). Implemented in Phase 7. */
export interface Mutator {
  id: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

/**
 * How to run a project's tests. naur builds the arguments itself from what it detected;
 * it never runs command strings taken from repository content (spec section 13, rule 6).
 */
export interface TestCommand {
  runner: 'vitest' | 'jest' | 'pytest' | 'cargo' | 'go' | 'maven' | 'gradle' | 'dotnet';
  /** Directory to run in (absolute). */
  cwd: string;
  /** Program and arguments for the full suite. The program is resolved when the command runs. */
  argv: string[];
  /** Program and arguments to run only the tests related to `files`, if the runner supports it. */
  relatedArgv?: (files: readonly string[]) => string[];
}

/** A region candidate returned by a language's syntax rules (naur extension). */
export interface RegionCandidate {
  name: string;
  kind: RegionKind;
  /** First node of the region's span (for example a decorator or a `const` declaration). */
  spanStart: Node;
  /** Last node of the region's span. */
  spanEnd: Node;
  /**
   * First node counted in `loc` and for the minimum size (default `spanStart`). Leading
   * decorators belong to the span and the content hash, but do not make a one-line function
   * a region.
   */
  locStart?: Node;
  /**
   * Qualified-name parts placed before the name that are not enclosing nodes, for example a
   * Go method's receiver type (`func (s *Server) Handle` -> "Server.Handle").
   */
  prefix?: string[];
  /**
   * What tells overloads apart, for languages that have them: Java and C# parameter types,
   * the trait and type of a Rust impl. Regions with a signature get IDs that do not change
   * when overloads are reordered. Languages without overloads leave it undefined.
   */
  signature?: string;
}

/**
 * Language-specific region rules (naur extension). The generic extractor in core runs
 * `regionQuery` and asks these rules what each captured node is.
 */
export interface RegionSyntax {
  /** Decide whether a node captured by `regionQuery` is a region, and describe it. */
  classify(node: Node): RegionCandidate | undefined;
  /** The name an enclosing node adds to qualified names (class, namespace, object, function). */
  scopeName(node: Node): string | undefined;
}

export interface LanguagePlugin {
  id: LangId;
  /** File extensions including the dot, lower case. */
  extensions: string[];
  /** File name of the default grammar in the package's grammar/ folder. */
  grammarWasm: string;
  /** Grammar file for a path; for example TypeScript uses the TSX grammar for .tsx (naur extension). */
  grammarFor(file: string): string;
  /** Tree-sitter query whose `@region` captures are region candidates. */
  regionQuery: string;
  /** Tree-sitter query whose `@call` captures are calls (`@callee` is the called expression). */
  callQuery: string;
  /**
   * naur extension: tree-sitter query whose captures are mutation targets (spec section 10.1).
   * Capture names are operator classes: @relational, @equality, @connector, @arithmetic,
   * @negation with @negation.operand, @literal, @return, @call with @call.callee, @arguments,
   * @condition, @bound, @check, and @try with @try.operand. Names starting with "_" are helpers.
   */
  mutationQuery: string;
  /**
   * naur extension: tree-sitter query for call resolution (spec section 10.3). @import captures
   * whole import statements; @namespace the package or namespace a file declares (Java, C#).
   */
  importQuery: string;
  /**
   * naur extension: tree-sitter query whose @local captures are parameter and local variable
   * names. A call to such a name inside its function is not a call to a function (section 10.3).
   */
  scopeQuery: string;
  /** Queries for literal test assertions (Phase 8). */
  literalAssertQueries: string[];
  /** Mutation operators (Phase 7). */
  mutators: Mutator[];
  /** Globs (POSIX, repo-relative) that identify test files. */
  testFileGlobs: string[];
  /** Region rules for the generic extractor (naur extension). */
  syntax: RegionSyntax;
  detectTestCommand(root: string): Promise<TestCommand | null>;
}

export interface AgentAdapter {
  id: AgentId;
  /**
   * naur extension: "lines" when the tool's logs show which lines it wrote; "sessions-only"
   * when they only show that sessions happened (doctor says so, spec section 22, Phase 5).
   */
  capability?: 'lines' | 'sessions-only';
  /** Log files for this repository. */
  locate(repoRoot: string): Promise<string[]>;
  /**
   * Write events of one log file. naur extension: lines that cannot be read are skipped and
   * reported through `onWarning`; a log never makes parsing fail.
   */
  parse(
    file: string,
    onWarning?: (warning: LogWarning) => void,
    /** naur extension: the repository being attributed, so a shared store can be filtered. */
    scope?: { repoRoot: string },
  ): AsyncIterable<WriteEvent>;
  /**
   * naur extension: the capability of one located log or store, when it differs from the
   * adapter's (an OpenCode store in a layout naur cannot read yet is "sessions-only").
   */
  capabilityOf?(file: string): Promise<'lines' | 'sessions-only'>;
}
