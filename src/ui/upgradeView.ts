// "Bài nâng cấp" on the website: the student's essay with errors crossed out and numbered, next
// to the upgraded copy (corrections in dark green, band upgrades in purple italics).
import {
  buildUpgrade,
  circled,
  segParagraphs,
  type UpgradeData,
  type UpgradeError,
  type UpSeg,
} from '../../shared/upgrade';
import { h } from '../dom';

function segNode(s: UpSeg): Node {
  const num = s.n !== undefined ? h('sup', { class: `up-n up-n-${s.kind}` }, circled(s.n)) : null;
  switch (s.kind) {
    case 'error':
      return h('span', null, h('s', { class: 'up-error' }, s.text), num);
    case 'fix':
      return h('span', null, h('b', { class: 'up-fix' }, s.text), num);
    case 'up':
      return h('i', { class: 'up-up' }, s.text);
    default:
      return document.createTextNode(s.text);
  }
}

function paragraphs(segs: UpSeg[]): HTMLElement {
  return h(
    'div',
    { class: 'up-text' },
    ...segParagraphs(segs).map((p) => h('p', null, ...p.map(segNode))),
  );
}

export function upgradeLegend(): HTMLElement {
  return h(
    'p',
    { class: 'up-legend' },
    h('s', { class: 'up-error' }, 'gạch đỏ'),
    ' = lỗi trong bài (số ①② khớp danh sách lỗi) · ',
    h('b', { class: 'up-fix' }, 'xanh lá đậm'),
    ' = chỗ đã sửa · ',
    h('i', { class: 'up-up' }, 'tím nghiêng'),
    ' = chỗ nâng band · chữ đen = giữ nguyên',
  );
}

/** Both versions; null when there is nothing to show (no replacement corrections, no upgrades). */
export function upgradeView(
  body: string,
  errors: UpgradeError[],
  upgrade: UpgradeData | null | undefined,
  opts: { overall?: number | null; teacher?: boolean } = {},
): HTMLElement | null {
  const built = buildUpgrade(body, errors, upgrade ?? null);
  if (!built.fixes && !built.ups) return null;
  const notes = (upgrade?.items ?? []).filter((u) => u.note);
  return h(
    'section',
    { class: 'upgrade', dataset: { testid: 'upgrade' } },
    h('h2', null, opts.teacher ? 'Bài nâng cấp (học sinh sẽ thấy)' : 'Bài nâng cấp'),
    upgradeLegend(),
    h(
      'div',
      { class: 'up-cols' },
      h('div', null, h('h3', null, 'Bài của em (giữ nguyên)'), paragraphs(built.original)),
      h(
        'div',
        null,
        h('h3', null, 'Bài nâng cấp'),
        paragraphs(built.upgraded),
        upgrade?.band !== null && upgrade?.band !== undefined
          ? h(
              'p',
              { class: 'up-band' },
              `Bản nâng cấp này ở khoảng band ${upgrade.band.toFixed(1)}`,
              opts.overall ? ` (bài của em: ${opts.overall.toFixed(1)}).` : '.',
            )
          : null,
      ),
    ),
    notes.length
      ? h(
          'div',
          null,
          h('h3', null, 'Vì sao những chỗ tím giúp nâng band'),
          h(
            'ul',
            { class: 'up-notes' },
            ...notes.map((u) =>
              h('li', null, h('i', { class: 'up-up' }, u.improved), ': ', u.note),
            ),
          ),
        )
      : null,
  );
}
