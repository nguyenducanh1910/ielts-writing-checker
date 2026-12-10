import { describe, expect, it } from 'vitest';
import { parseClaudeReply } from '../../shared/claude';
import {
  buildUpgrade,
  cleanUpgrade,
  isReplacement,
  placeUpgrades,
  upgradeHtml,
} from '../../shared/upgrade';

const body =
  'Nowadays many people think goverment should pay for university.\nI agree with this idea.';
const at = (s: string) => ({ start: body.indexOf(s), end: body.indexOf(s) + s.length });

describe('bài nâng cấp', () => {
  it('tells replacement corrections from advice', () => {
    expect(isReplacement({ excerpt: 'goverment', correction: 'government' })).toBe(true);
    expect(isReplacement({ excerpt: 'I agree', correction: 'Add a reason for your view.' })).toBe(
      false,
    );
    expect(isReplacement({ excerpt: 'x', correction: 'Nên thêm ví dụ' })).toBe(false);
    expect(isReplacement({ excerpt: 'x', correction: '' })).toBe(false);
  });

  it('keeps the original, crosses out errors and puts fixes and upgrades in the copy', () => {
    const errors = [
      {
        ...at('goverment'),
        excerpt: 'goverment',
        correction: 'the government',
        criterion: 'lexical',
      },
      {
        ...at('I agree with this idea.'),
        excerpt: 'I agree…',
        correction: 'State your reasons.',
        criterion: 'task',
      },
    ];
    const items = placeUpgrades(
      body,
      [
        {
          excerpt: 'many people think',
          improved: 'it is widely believed that',
          note: 'cấu trúc bị động',
        },
        { excerpt: 'goverment', improved: 'x', note: '' }, // overlaps an error: dropped
      ],
      errors,
    );
    expect(items).toHaveLength(1);
    const r = buildUpgrade(body, errors, { items, band: 6.5 });
    expect(r.fixes).toBe(1);
    expect(r.ups).toBe(1);
    expect(r.original.filter((s) => s.kind === 'error').map((s) => s.n)).toEqual([1, 2]);
    const up = r.upgraded.map((s) => s.text).join('');
    expect(up).toBe(
      'Nowadays it is widely believed that the government should pay for university.\nI agree with this idea.',
    );
    expect(r.upgraded.find((s) => s.kind === 'fix')?.n).toBe(1);
    const html = upgradeHtml(body, errors, { items, band: 6.5 }, { overall: 5.5 });
    expect(html).toContain('line-through');
    expect(html).toContain('#6B21A8');
    expect(html).toContain('band 6.5');
    expect(html).not.toContain('background');
  });

  it('returns nothing when there is nothing to upgrade', () => {
    expect(upgradeHtml(body, [], null)).toBe('');
  });

  it('cleans stored data and drops overlaps or bad offsets', () => {
    expect(cleanUpgrade(null, 10)).toBeNull();
    const c = cleanUpgrade(
      {
        items: [
          { start: 0, end: 4, improved: 'A', note: 'n' },
          { start: 2, end: 6, improved: 'B' },
          { start: 5, end: 99, improved: 'C' },
        ],
        band: '7',
      },
      20,
    );
    expect(c).toEqual({ items: [{ start: 0, end: 4, improved: 'A', note: 'n' }], band: 7 });
  });

  it('reads optional upgrades in the AI reply without failing on bad items', () => {
    const reply = {
      scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
      feedback: { task: 'a', coherence: 'b', lexical: 'c', grammar: 'd' },
      general_comment: 'ok',
      errors: [],
      upgrades: [
        { excerpt: 'many people', improved: 'a large number of people', note: 'x' },
        5,
        { excerpt: '' },
      ],
      upgraded_band: 6.5,
    };
    const r = parseClaudeReply(JSON.stringify(reply));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.upgrades).toHaveLength(1);
      expect(r.value.upgradedBand).toBe(6.5);
    }
    const old = parseClaudeReply(
      JSON.stringify({ ...reply, upgrades: undefined, upgraded_band: undefined }),
    );
    expect(old.ok && old.value.upgrades).toEqual([]);
  });
});
