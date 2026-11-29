// From line labels to region attribution (spec section 6.5).
import type { AgentId, Confidence, LineLabel, Region, RegionAttribution } from '@naur/core';
import { splitLines } from '@naur/core';

export interface Thresholds {
  /** Share at or above which a region is "agent". Default 0.7. */
  agent: number;
  /** Share at or below which a region is "human". Default 0.1. */
  human: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { agent: 0.7, human: 0.1 };

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

function lowest(confidences: readonly Confidence[]): Confidence {
  return confidences.reduce<Confidence>((a, b) => (RANK[b] < RANK[a] ? b : a), 'high');
}

/**
 * Attribution of one region from its file's line labels.
 * - agentShare: agent-written non-blank lines / all non-blank lines.
 * - state: agent if share >= agent threshold, human if <= human threshold, else mixed.
 * - confidence: the lowest among agent-labelled lines (conservative); for a region without
 *   agent lines, the lowest among its lines. A region without non-blank lines is human, low.
 */
export function attributeRegion(
  region: Pick<Region, 'id' | 'startLine' | 'endLine'>,
  labels: readonly LineLabel[],
  fileLines: readonly string[],
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): RegionAttribution {
  const byLine = new Map(labels.map((l) => [l.line, l]));
  const counted: LineLabel[] = [];
  for (let line = region.startLine; line <= region.endLine; line++) {
    if ((fileLines[line - 1] ?? '').trim() === '') continue;
    counted.push(
      byLine.get(line) ?? { line, author: 'human', confidence: 'low', source: 'default' },
    );
  }
  if (counted.length === 0) {
    return { regionId: region.id, agentShare: 0, state: 'human', confidence: 'low', agents: [] };
  }
  const agentLines = counted.filter((l) => l.author === 'agent');
  const agentShare = agentLines.length / counted.length;
  const state =
    agentShare >= thresholds.agent ? 'agent' : agentShare <= thresholds.human ? 'human' : 'mixed';
  const agents = [
    ...new Set(agentLines.map((l) => l.agent ?? 'unknown-agent')),
  ].sort() as AgentId[];
  const confidence = lowest((agentLines.length ? agentLines : counted).map((l) => l.confidence));
  return { regionId: region.id, agentShare, state, confidence, agents };
}

/** Attribution of every region of one file. */
export function attributeRegions(
  regions: readonly Pick<Region, 'id' | 'startLine' | 'endLine'>[],
  labels: readonly LineLabel[],
  source: string,
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): RegionAttribution[] {
  const lines = splitLines(source);
  return regions.map((r) => attributeRegion(r, labels, lines, thresholds));
}
