import { describe, expect, it } from 'vitest';
import { overlap, phrases, suspicion } from '../../shared/suspicion';

const essay =
  'Some people believe that university education should be free for every student because it helps poor families and builds a skilled workforce for the whole country in the future.';
const empty = { bands: [], errorRates: [], wordLengths: [] };

describe('mức nghi ngờ', () => {
  it('measures phrase overlap between two essays', () => {
    expect(overlap(phrases(essay), phrases(essay))).toBe(1);
    expect(
      overlap(
        phrases(essay),
        phrases('A completely different text about cities and traffic jams in big towns today.'),
      ),
    ).toBe(0);
  });

  it('flags copying from a classmate and a sudden jump, with reasons', () => {
    const r = suspicion({
      body: essay,
      peers: [{ name: 'Minh', body: essay + ' Another sentence here.' }],
      history: { bands: [5, 5.5, 5], errorRates: [8, 9, 7], wordLengths: [3.9, 4, 4.1] },
      band: 7.5,
      errorRate: 1,
      aiEstimates: [80, 60],
    });
    expect(r.score).toBeGreaterThanOrEqual(80);
    expect(r.reasons[0].text).toContain('Minh');
    expect(r.reasons.map((x) => x.source)).toEqual(['overlap', 'history', 'ai']);
  });

  it('stays low for an ordinary essay and keeps the AI guess at a low weight', () => {
    const r = suspicion({
      body: essay,
      peers: [],
      history: empty,
      band: 6,
      errorRate: 5,
      aiEstimates: [100],
    });
    expect(r.score).toBe(15);
    expect(r.reasons).toHaveLength(1);
  });
});
