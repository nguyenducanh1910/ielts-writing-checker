// Preview of what the student will receive, shown before a score is sent:
// the essay page (scores, feedback, highlighted errors) and the result email.
import { CRITERIA, criterionLabel, type Criterion, type TaskType } from '../../../shared/constants';
import { h } from '../../dom';
import type { ScoreView } from '../../types';
import type { UpgradeData } from '../../../shared/upgrade';
import { badge, notice } from '../../ui/components';
import { essayText, highlightLegend } from '../../ui/essayText';
import { formatBand, formatDateTime } from '../../ui/format';
import { markdown } from '../../ui/markdown';
import { downloadDocx, printPdf, type ReportData } from '../../ui/feedbackReport';
import { tabs } from '../../ui/tabs';
import { upgradeView } from '../../ui/upgradeView';
import { scoreTable } from '../student/essayDetail';

export interface ServerPreview {
  to: string;
  studentName: string;
  overall: number;
  rewriteDueAt: string | null;
  delivery: 'send' | 'no_email' | 'none' | 'held';
  /** Writing Task 1/2 pair: the other task's label ('' when there is none). */
  pairTask?: string;
  subject: string;
  html: string;
  text: string;
  /** More than 0: the student does this many practice tasks before seeing the result. */
  practiceTasks: number;
}

export interface PreviewContent {
  taskType: TaskType;
  body: string;
  criteria: Record<Criterion, number>;
  feedback: Record<Criterion, string>;
  generalComment: string;
  errors: Array<{
    key: string;
    category: string;
    criterion: Criterion | null;
    excerpt: string;
    start: number | null;
    end: number | null;
    correction: string;
    note: string;
  }>;
  rewriteNote: string;
  /** For the downloadable feedback form. */
  prompt?: string;
  submittedAt?: string | null;
  wordCount?: number;
  className?: string;
  title?: string;
  upgrade?: UpgradeData | null;
}

function reportData(p: PreviewContent, server: ServerPreview): ReportData {
  return {
    studentName: server.studentName,
    className: p.className,
    title: p.title,
    taskType: p.taskType,
    prompt: p.prompt,
    submittedAt: p.submittedAt,
    wordCount: p.wordCount,
    body: p.body,
    overall: server.overall,
    criteria: p.criteria,
    feedback: p.feedback,
    generalComment: p.generalComment,
    errors: p.errors,
    rewriteNote: p.rewriteNote,
    rewriteDueAt: server.rewriteDueAt,
    upgrade: p.upgrade ?? null,
  };
}

function studentView(p: PreviewContent, server: ServerPreview): HTMLElement {
  const score: ScoreView = {
    criteria: p.criteria,
    overall: server.overall,
    feedback: p.feedback,
    generalComment: p.generalComment,
    updatedAt: '',
  };
  const sorted = [...p.errors].sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  return h(
    'div',
    { class: 'preview-student' },
    h(
      'div',
      { class: 'score-summary' },
      h(
        'div',
        { class: 'band-hero' },
        h('span', null, 'Overall band'),
        h('strong', null, formatBand(server.overall)),
      ),
      scoreTable(score, p.taskType),
    ),
    server.rewriteDueAt
      ? notice(
          'warning',
          h('h3', null, 'Rewrite required'),
          p.rewriteNote ? h('p', null, p.rewriteNote) : null,
          h('p', null, `Due ${formatDateTime(server.rewriteDueAt)}`),
        )
      : null,
    h('h3', null, 'Feedback'),
    p.generalComment.trim()
      ? h('div', { class: 'card' }, markdown(p.generalComment))
      : notice('warning', 'There is no general comment.'),
    ...CRITERIA.map((c) =>
      h(
        'div',
        { class: `card criterion-card crit-${c}` },
        h('h4', null, criterionLabel(c, p.taskType)),
        p.feedback[c].trim()
          ? markdown(p.feedback[c])
          : h('p', { class: 'hint' }, 'No feedback for this criterion.'),
      ),
    ),
    h('h3', null, `Essay with highlighted errors (${sorted.length})`),
    highlightLegend(),
    essayText(
      p.body,
      sorted.map((e) => ({
        id: e.key,
        start: e.start,
        end: e.end,
        label: e.category,
        correction: e.correction,
        criterion: e.criterion,
      })),
    ),
    sorted.length
      ? h(
          'ol',
          { class: 'error-list' },
          ...sorted.map((e) =>
            h(
              'li',
              null,
              h('strong', null, e.category),
              h(
                'div',
                null,
                h('span', { class: 'excerpt' }, `“${e.excerpt}”`),
                ' → ',
                h('span', { class: 'correction' }, e.correction),
              ),
              e.note ? h('div', { class: 'hint' }, e.note) : null,
            ),
          ),
        )
      : null,
    upgradeView(p.body, p.errors, p.upgrade, { overall: server.overall }),
  );
}

function emailView(server: ServerPreview): HTMLElement {
  const frame = h('iframe', {
    class: 'email-frame',
    title: 'Result email preview',
    // No scripts, forms or navigation inside the preview.
    sandbox: '',
    referrerpolicy: 'no-referrer',
  });
  frame.srcdoc = server.html;
  return h(
    'div',
    null,
    h(
      'dl',
      { class: 'email-meta' },
      h('dt', null, 'To'),
      h('dd', null, server.to || '(no email address)'),
      h('dt', null, 'Subject'),
      h('dd', null, server.subject),
    ),
    frame,
    h(
      'details',
      null,
      h('summary', null, 'Plain-text version'),
      h('pre', { class: 'plain-text', tabindex: '0' }, server.text),
    ),
  );
}

/** What the admin chose in the preview: go back to editing, send, or send and open the next essay. */
export type PreviewChoice = 'back' | 'send' | 'next';

/** Show the preview and resolve with the admin's choice. */
export function openResultPreview(
  content: PreviewContent,
  server: ServerPreview,
  options: { alreadyScored: boolean },
): Promise<PreviewChoice> {
  return new Promise((resolve) => {
    const delivery =
      server.delivery === 'send'
        ? notice(
            'info',
            `When you send, ${server.studentName} sees this on the website and receives the email at ${server.to}.`,
          )
        : server.delivery === 'held'
          ? notice(
              'info',
              `${server.studentName} handed in ${server.pairTask || 'the other task'} with this one. The score is saved now; one email with both tasks and the overall Writing band goes out when you submit ${server.pairTask || 'the other task'}.`,
            )
          : server.delivery === 'no_email'
            ? notice(
                'warning',
                `${server.studentName} has no email address. The score is saved, but no email is sent.`,
              )
            : notice(
                'info',
                'The updated score and feedback appear on the website. No email is sent (tick “Notify student again” to send one).',
              );
    const sendLabel =
      server.delivery === 'send'
        ? options.alreadyScored
          ? 'Send updated result'
          : 'Send to student'
        : 'Save final score';
    const nextLabel =
      server.delivery === 'send' ? 'Send and open next essay' : 'Save and open next essay';
    const returnFocus = document.activeElement as HTMLElement | null;
    const dialog = h(
      'dialog',
      { class: 'dialog preview-dialog', 'aria-labelledby': 'preview-title' },
      h('h2', { id: 'preview-title', tabindex: '-1' }, 'Preview: what the student will receive'),
      h(
        'p',
        { class: 'hint' },
        'Nothing has been saved or sent yet. Go back to edit anything, then preview again.',
      ),
      delivery,
      server.practiceTasks > 0
        ? notice(
            'info',
            `The student first completes ${server.practiceTasks} short practice ${server.practiceTasks === 1 ? 'task' : 'tasks'} about their errors. Until then the website and the email do not show the band or feedback.`,
          )
        : null,
      tabs(
        [
          { id: 'page', label: 'Essay page', panel: studentView(content, server) },
          {
            id: 'email',
            label: server.delivery === 'send' ? 'Email' : 'Email (not sent)',
            panel: emailView(server),
          },
        ],
        'Preview',
      ).element,
      h(
        'div',
        { class: 'actions preview-actions' },
        h('button', { type: 'button', class: 'btn', 'data-back': '' }, 'Back to editing'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'data-docx': '',
            title: 'Detailed feedback form (.docx)',
          },
          'Download Word',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            'data-pdf': '',
            title: 'Opens the print dialog: choose “Save as PDF”',
          },
          'Download PDF',
        ),
        h('button', { type: 'button', class: 'btn', 'data-send': '' }, sendLabel),
        h('button', { type: 'button', class: 'btn btn-primary', 'data-next': '' }, nextLabel),
        server.delivery === 'send' ? badge(`To: ${server.to}`) : null,
      ),
    );
    const close = (value: PreviewChoice) => {
      dialog.close();
      dialog.remove();
      if (returnFocus?.isConnected) returnFocus.focus();
      resolve(value);
    };
    dialog.querySelector('[data-back]')!.addEventListener('click', () => close('back'));
    // Downloading does not save or send anything; the preview stays open.
    dialog
      .querySelector('[data-docx]')!
      .addEventListener('click', () => downloadDocx(reportData(content, server)));
    dialog
      .querySelector('[data-pdf]')!
      .addEventListener('click', () => printPdf(reportData(content, server)));
    dialog.querySelector('[data-send]')!.addEventListener('click', () => close('send'));
    dialog.querySelector('[data-next]')!.addEventListener('click', () => close('next'));
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      close('back');
    });
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.querySelector<HTMLElement>('#preview-title')?.focus();
  });
}
