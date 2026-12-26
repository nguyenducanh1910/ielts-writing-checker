// 26/12: download the Word feedback form of every scored essay in the current filter as one .zip
// (for example a class's final test). One `admin.essay` call per essay, three at a time; the forms
// are built in the browser like the single "Tải Word" button.
import type { TaskType } from '../../../shared/constants';
import { api } from '../../api';
import { h } from '../../dom';
import { buildDocx, zipStore, type ReportData } from '../../ui/feedbackReport';
import { toast } from '../../ui/components';
import { taskLabel } from '../../ui/format';
import type { AdminEssayResponse, QueueItem } from './types';

export function reportFromEssay(d: AdminEssayResponse): ReportData | null {
  const e = d.essay;
  if (!e.score) return null;
  return {
    studentName: d.student?.name ?? '',
    className: d.student?.className ?? '',
    title: d.assignment?.title ?? e.assignmentTitle ?? undefined,
    taskType: e.taskType as TaskType,
    prompt: e.prompt,
    submittedAt: e.submittedAt,
    wordCount: e.wordCount,
    body: e.body,
    overall: e.score.overall,
    criteria: e.score.criteria,
    feedback: e.score.feedback,
    generalComment: e.score.generalComment,
    errors: e.errors.map((x) => ({
      category: x.category,
      excerpt: x.excerpt,
      start: x.start,
      end: x.end,
      correction: x.correction,
      note: x.note,
      criterion: x.criterion,
    })),
    upgrade: e.score.upgrade ?? null,
  };
}

/** "Tên - Task 2 - Nhận xét.docx", unique within the zip. */
export function docxEntryName(student: string, taskType: string, used: Set<string>): string {
  const clean = (x: string) =>
    x
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const base = `${clean(student) || 'Hoc sinh'} - ${clean(taskLabel(taskType))} - Nhận xét`;
  let name = `${base}.docx`;
  for (let i = 2; used.has(name); i++) name = `${base} (${i}).docx`;
  used.add(name);
  return name;
}

export function feedbackZipButton(items: QueueItem[], zipTitle: string): HTMLElement | null {
  const scored = items.filter((i) => i.scoredAt);
  if (!scored.length) return null;
  const b = h(
    'button',
    { type: 'button', class: 'btn', 'data-testid': 'feedback-zip' },
    `Tải ${scored.length} phiếu nhận xét Word (.zip)`,
  );
  b.addEventListener('click', () => {
    void (async () => {
      const label = b.textContent ?? '';
      b.disabled = true;
      const files: Array<{ name: string; data: Uint8Array }> = [];
      const failed: string[] = [];
      const used = new Set<string>();
      let next = 0;
      let done = 0;
      const worker = async () => {
        while (next < scored.length) {
          const item = scored[next++];
          try {
            const d = await api<AdminEssayResponse>('admin.essay', { id: item.id });
            const r = reportFromEssay(d);
            if (r)
              files.push({
                name: docxEntryName(r.studentName, item.taskType, used),
                data: buildDocx(r),
              });
            else failed.push(item.studentName);
          } catch {
            failed.push(item.studentName);
          }
          b.textContent = `Đang tạo ${++done}/${scored.length} phiếu…`;
        }
      };
      try {
        await Promise.all([worker(), worker(), worker()]);
        if (!files.length) {
          toast('Không tạo được phiếu nào.', 'error');
          return;
        }
        files.sort((x, y) => x.name.localeCompare(y.name, 'vi'));
        const url = URL.createObjectURL(
          new Blob([zipStore(files) as BlobPart], { type: 'application/zip' }),
        );
        const safe = zipTitle
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/Đ/g, 'D')
          .replace(/[\\/:*?"<>|]+/g, ' ')
          .trim();
        const a = h('a', { href: url, download: `Nhan xet - ${safe || 'Writing'}.zip` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        toast(
          `Đã tải ${files.length} phiếu.` +
            (failed.length ? ` Không tạo được: ${failed.join(', ')}.` : ''),
          failed.length ? 'error' : undefined,
        );
      } finally {
        b.disabled = false;
        b.textContent = label;
      }
    })();
  });
  return b;
}
