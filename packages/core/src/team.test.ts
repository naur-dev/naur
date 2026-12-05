import { describe, expect, it } from 'vitest';
import type { CoverageRegion } from './coverage.ts';
import {
  roundTenth,
  TEAM_MIN_MEMBERS,
  type TeamFile,
  TeamFileSchema,
  teamFileFor,
  teamView,
} from './team.ts';

const region = (id: string, file: string, over: Partial<CoverageRegion> = {}): CoverageRegion => ({
  id,
  file,
  name: id,
  qualifiedName: id,
  state: 'agent',
  agentShare: 1,
  weight: 1,
  retrievability: 0,
  loc: 10,
  agentLines: 10,
  highConfidenceAgentLines: 10,
  ...over,
});

const file = (member: string, regions: Record<string, number>): TeamFile => ({
  schemaVersion: 1,
  member,
  regions,
});

describe('team files (section 9.4)', () => {
  it("hold only rounded R for agent-written regions, under the member's ID", () => {
    const regions = [
      region('b', 'src/a.ts', { retrievability: 0.86 }),
      region('a', 'src/a.ts', { retrievability: 0.04, state: 'mixed', agentShare: 0.5 }),
      region('h', 'src/h.ts', { retrievability: 0.9, state: 'human', agentShare: 0 }),
    ];
    const f = teamFileFor('0123456789abcdef', regions);
    expect(f).toEqual({
      schemaVersion: 1,
      member: '0123456789abcdef',
      regions: { a: 0, b: 0.9 },
    });
    expect(Object.keys(f.regions)).toEqual(['a', 'b']);
    expect(TeamFileSchema.parse(f)).toEqual(f);
    // Nothing but the schema's fields: no names, times or answers.
    expect(TeamFileSchema.safeParse({ ...f, name: 'me' }).success).toBe(false);
    expect(TeamFileSchema.safeParse({ ...f, regions: { a: 0.85 } }).success).toBe(false);
    expect(TeamFileSchema.safeParse({ ...f, member: 'Me@Example.com' }).success).toBe(false);
  });

  it('round R to one decimal inside 0..1', () => {
    expect(roundTenth(0.649)).toBe(0.6);
    expect(roundTenth(0.65)).toBe(0.7);
    expect(roundTenth(1.2)).toBe(1);
    expect(roundTenth(-0.1)).toBe(0);
  });
});

describe('team view (sections 9.4, 15.6)', () => {
  const regions = [
    region('a1', 'src/api/a.ts', { weight: 3 }),
    region('a2', 'src/api/b.ts', { weight: 1 }),
    region('u1', 'src/ui/c.ts', { weight: 2, agentShare: 0.5, state: 'mixed' }),
    region('h1', 'src/ui/h.ts', { weight: 9, state: 'human', agentShare: 0 }),
  ];
  const three = [
    file('aaaaaaaaaaaaaaaa', { a1: 0.9, a2: 0.2, u1: 0.7 }),
    file('bbbbbbbbbbbbbbbb', { a1: 0.7, a2: 0.6 }),
    file('cccccccccccccccc', { a1: 0.1, u1: 0.3 }),
  ];

  it('counts a region understood by one member, and by two, weighted by risk', () => {
    const view = teamView(regions, three);
    expect(view.members).toBe(3);
    expect(view.byDirectoryShown).toBe(true);
    // Weights × share: a1 3, a2 1, u1 1 (human h1 left out). One member ≥ 0.7: a1, u1 → 4/5.
    // Two members: a1 only → 3/5.
    expect(view.total).toEqual({ team: 0.8, twoPerson: 0.6, regions: 3 });
    expect(view.directories).toEqual([
      { path: 'src/api', team: 0.75, twoPerson: 0.75, regions: 2 },
      { path: 'src/ui', team: 1, twoPerson: 0, regions: 1 },
    ]);
  });

  it('shows only the repository total with fewer than 3 members', () => {
    expect(TEAM_MIN_MEMBERS).toBe(3);
    const two = teamView(regions, three.slice(0, 2));
    expect(two.members).toBe(2);
    expect(two.byDirectoryShown).toBe(false);
    expect(two.directories).toEqual([]);
    expect(two.total.team).toBe(0.8);
    // The same member twice is one member.
    const dup = teamView(regions, [...three.slice(0, 2), three[0] as TeamFile]);
    expect(dup.members).toBe(2);
    expect(dup.byDirectoryShown).toBe(false);
  });

  it('has nothing to show without agent-written regions or members', () => {
    expect(teamView([], three).total).toEqual({ team: null, twoPerson: null, regions: 0 });
    expect(teamView(regions, []).total).toEqual({ team: 0, twoPerson: 0, regions: 3 });
  });
});
