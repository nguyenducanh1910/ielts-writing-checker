// Admin: create assignments and follow each student's status.
import { TASK_TYPE_LABELS, TIME_LIMITS, type TaskType } from '../../../shared/constants';
import { api, ApiClientError } from '../../api';
import { h, replace } from '../../dom';
import { navigate, type RouteContext } from '../../router';
import { getConfig } from '../../state';
import {
  async,
  badge,
  busy,
  empty,
  errorBox,
  errorMessage,
  field,
  link,
  page,
  selectEl,
  showFieldErrors,
  table,
  toast,
} from '../../ui/components';
import { ASSIGNMENT_STATUS_LABELS, formatBand, formatDateTime, taskLabel } from '../../ui/format';
import { categoryFields } from '../../ui/categoryFields';
import { type PickedImage, readImageFile, remoteImage } from '../../ui/image';
import type { Option, ScoreView } from '../../types';

interface AssignmentListItem {
  id: string;
  title: string;
  taskType: string;
  opensAt: string;
  closesAt: string;
  timeLimitMinutes: number | null;
  students: number;
  counts: Record<string, number>;
}

export function assignmentsPage(): Node {
  return page(
    'Assignments',
    h(
      'p',
      null,
      link('/admin/assignments/new', 'Create an assignment', { class: 'btn btn-primary' }),
    ),
    async(
      () => api<AssignmentListItem[]>('admin.assignments.list'),
      (list) =>
        list.length
          ? table(
              ['Title', 'Task', 'Open', 'Close', 'Students', 'Status'],
              list.map((a) => [
                link(`/admin/assignments/${a.id}`, a.title),
                `${taskLabel(a.taskType)} · ${a.timeLimitMinutes} min`,
                formatDateTime(a.opensAt),
                formatDateTime(a.closesAt),
                String(a.students),
                Object.entries(a.counts)
                  .filter(([, n]) => n)
                  .map(([k, n]) => `${n} ${ASSIGNMENT_STATUS_LABELS[k].toLowerCase()}`)
                  .join(', ') || '–',
              ]),
            )
          : empty('No assignments yet.'),
      'Loading assignments…',
    ),
  );
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function newAssignmentPage(): Node {
  return page(
    'Create an assignment',
    async(
      async () => {
        const [config, students] = await Promise.all([
          getConfig(),
          api<Array<{ id: string; name: string; className: string }>>('admin.students'),
        ]);
        return { config, students };
      },
      ({ config, students }) => {
        let image: PickedImage | null = null;
        const title = h('input', { name: 'title', maxlength: '200' });
        const taskSel = selectEl(
          'taskType',
          [
            ...Object.entries(TASK_TYPE_LABELS).map(([value, label]) => ({ value, label })),
            { value: 'full', label: 'Task 1 + Task 2 (full test)' },
          ],
          'task2',
        );
        const full = fullTestParts(config.topics);
        const category = categoryFields(config.topics);
        const prompt = h('textarea', { name: 'prompt', rows: '5', maxlength: '4000' });
        const file = h('input', { type: 'file', name: 'image', accept: 'image/png,image/jpeg' });
        const imageField = field({
          label: 'Chart image (PNG or JPG, max 5 MB)',
          control: file,
          name: 'image',
        });
        const now = new Date();
        const opens = h('input', {
          type: 'datetime-local',
          name: 'opensAt',
          value: toLocalInput(now),
        });
        const closes = h('input', {
          type: 'datetime-local',
          name: 'closesAt',
          value: toLocalInput(new Date(now.getTime() + 7 * 86400000)),
        });
        const minutes = h('input', {
          type: 'number',
          name: 'timeLimitMinutes',
          min: '5',
          max: '180',
          value: String(TIME_LIMITS.task2),
        });
        const email = h('input', { type: 'checkbox', id: 'email-students' });
        const classBoxes = config.classes.map((c) => {
          const box = h('input', { type: 'checkbox', value: c.id, id: `cls-${c.id}` });
          return {
            box,
            el: h('label', { class: 'inline', for: `cls-${c.id}` }, box, ` ${c.label}`),
          };
        });
        const studentSel = h(
          'select',
          {
            name: 'studentIds',
            multiple: true,
            size: String(Math.min(8, Math.max(3, students.length))),
          },
          ...students.map((s) =>
            h('option', { value: s.id }, `${s.name}${s.className ? ` (${s.className})` : ''}`),
          ),
        );
        const status = h('div', { 'aria-live': 'polite' });
        const submit = h(
          'button',
          { type: 'submit', class: 'btn btn-primary' },
          'Create assignment',
        );
        const minutesField = field({
          label: 'Time limit (minutes)',
          control: minutes,
          name: 'timeLimitMinutes',
        });
        const single = h(
          'div',
          null,
          field({
            label: 'Prompt (hidden from students until they press Start test)',
            control: prompt,
            name: 'prompt',
          }),
          imageField,
        );
        const sync = () => {
          const isFull = taskSel.value === 'full';
          single.hidden = isFull;
          full.el.hidden = !isFull;
          full.minutesRow.hidden = !isFull;
          minutesField.hidden = isFull;
          for (const f of category.fields) if (isFull) f.hidden = true;
          if (isFull) return;
          imageField.hidden = taskSel.value !== 'task1_academic';
          category.setTaskType(taskSel.value);
          minutes.value = String(TIME_LIMITS[taskSel.value as TaskType]);
        };
        taskSel.addEventListener('change', sync);
        file.addEventListener('change', async () => {
          const f = file.files?.[0];
          if (!f) return;
          try {
            image = await readImageFile(f);
          } catch (err) {
            image = null;
            file.value = '';
            showFieldErrors(form, { image: errorMessage(err) });
          }
        });
        const form = h(
          'form',
          { class: 'card', novalidate: true },
          field({ label: 'Title', control: title, name: 'title' }),
          h(
            'div',
            { class: 'grid-3' },
            field({ label: 'Task type', control: taskSel, name: 'taskType' }),
            ...category.fields,
          ),
          single,
          full.el,
          h(
            'fieldset',
            { class: 'field', dataset: { field: 'classIds' } },
            h('legend', null, 'Classes'),
            ...classBoxes.map((c) => c.el),
            h('p', { class: 'field-error', 'aria-live': 'polite' }),
          ),
          field({
            label: 'Or chosen students (Ctrl/Cmd-click to select several)',
            control: studentSel,
            name: 'studentIds',
          }),
          h(
            'div',
            { class: 'grid-3' },
            field({ label: 'Opens', control: opens, name: 'opensAt' }),
            field({ label: 'Closes', control: closes, name: 'closesAt' }),
            minutesField,
          ),
          full.minutesRow,
          h(
            'div',
            { class: 'field checkbox' },
            email,
            h(
              'label',
              { for: 'email-students' },
              'Email the students now (each email counts toward the daily Gmail quota)',
            ),
          ),
          submit,
          status,
        );
        sync();
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          void busy(submit, 'Creating…', async () => {
            try {
              const isFull = taskSel.value === 'full';
              const task = isFull
                ? full.values()
                : {
                    ...category.values(),
                    prompt: prompt.value,
                    image: taskSel.value === 'task1_academic' ? (image ?? undefined) : undefined,
                    timeLimitMinutes: Number(minutes.value),
                  };
              const res = await api<{ id: string; emails: Record<string, number> }>(
                'admin.assignments.create',
                {
                  title: title.value,
                  taskType: taskSel.value,
                  ...task,
                  classIds: classBoxes.filter((c) => c.box.checked).map((c) => c.box.value),
                  studentIds: [...studentSel.selectedOptions].map((o) => o.value),
                  opensAt: opens.value ? new Date(opens.value).toISOString() : '',
                  closesAt: closes.value ? new Date(closes.value).toISOString() : '',
                  emailStudents: email.checked,
                },
              );
              const sent = Object.entries(res.emails)
                .map(([k, n]) => `${n} ${k}`)
                .join(', ');
              toast(`Assignment created.${sent ? ` Emails: ${sent}.` : ''}`);
              navigate(`/admin/assignments/${res.id}`);
            } catch (err) {
              if (err instanceof ApiClientError) {
                showFieldErrors(form, err.fields);
                full.showErrors(err.fields);
              }
              replace(status, errorBox(err));
            }
          });
        });
        return form;
      },
    ),
  );
}

/** Task 1 and Task 2 parts of a full test: each with its own prompt, category and time limit. */
function fullTestParts(topics: Option[]) {
  let image: PickedImage | null = null;
  const mk = (taskType: 'task1_academic' | 'task2') => {
    const category = categoryFields(topics);
    category.setTaskType(taskType);
    const prompt = h('textarea', { name: 'prompt', rows: '5', maxlength: '4000' });
    const minutes = h('input', {
      type: 'number',
      name: 'timeLimitMinutes',
      min: '5',
      max: '180',
      value: String(TIME_LIMITS[taskType]),
    });
    return { category, prompt, minutes };
  };
  const t1 = mk('task1_academic');
  const t2 = mk('task2');
  const file = h('input', { type: 'file', name: 'image', accept: 'image/png,image/jpeg' });
  const box1 = h(
    'fieldset',
    { class: 'card' },
    h('legend', null, 'Task 1 Academic'),
    h('div', { class: 'grid-3' }, ...t1.category.fields.filter((f) => !f.hidden)),
    field({ label: 'Task 1 prompt', control: t1.prompt, name: 'prompt' }),
    field({ label: 'Chart image (PNG or JPG, max 5 MB)', control: file, name: 'image' }),
  );
  const box2 = h(
    'fieldset',
    { class: 'card' },
    h('legend', null, 'Task 2'),
    h('div', { class: 'grid-3' }, ...t2.category.fields.filter((f) => !f.hidden)),
    field({ label: 'Task 2 prompt', control: t2.prompt, name: 'prompt' }),
  );
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      image = await readImageFile(f);
      showFieldErrors(box1, {});
    } catch (err) {
      image = null;
      file.value = '';
      showFieldErrors(box1, { image: errorMessage(err) });
    }
  });
  const m1 = field({
    label: 'Task 1 time (minutes)',
    control: t1.minutes,
    name: 'task1.timeLimitMinutes',
  });
  const m2 = field({
    label: 'Task 2 time (minutes)',
    control: t2.minutes,
    name: 'task2.timeLimitMinutes',
  });
  const minutesRow = h(
    'div',
    { class: 'grid-3' },
    m1,
    m2,
    h(
      'p',
      { class: 'hint' },
      'Students see two tests (Task 1 and Task 2), each with its own timer.',
    ),
  );
  const el = h(
    'div',
    null,
    h(
      'p',
      { class: 'hint' },
      'Creates two linked assignments with the same classes and dates. The results go to each student in one email with the overall Writing band.',
    ),
    box1,
    box2,
  );
  const pick = (fields: Record<string, string> | undefined, prefix: string) =>
    Object.fromEntries(
      Object.entries(fields ?? {})
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, v]) => [k.slice(prefix.length), v]),
    );
  return {
    el,
    minutesRow,
    values: () => ({
      task1: {
        ...t1.category.values(),
        prompt: t1.prompt.value,
        image: image ?? undefined,
        timeLimitMinutes: Number(t1.minutes.value),
      },
      task2: {
        ...t2.category.values(),
        prompt: t2.prompt.value,
        timeLimitMinutes: Number(t2.minutes.value),
      },
    }),
    showErrors: (fields: Record<string, string> | undefined) => {
      const e1 = pick(fields, 'task1.');
      const e2 = pick(fields, 'task2.');
      showFieldErrors(box1, e1);
      showFieldErrors(box2, e2);
    },
  };
}

interface AssignmentDetail {
  id: string;
  title: string;
  taskType: string;
  prompt: string;
  hasImage: boolean;
  pair: { id: string; title: string; taskType: string } | null;
  classLabels: string[];
  opensAt: string;
  closesAt: string;
  timeLimitMinutes: number;
  students: Array<{
    studentId: string;
    name: string;
    className: string;
    status: string;
    essayId: string | null;
    essayStatus: string | null;
    submittedAt: string | null;
    score: ScoreView | null;
  }>;
}

const STATUS_KIND: Record<string, string> = {
  not_started: '',
  in_progress: 'info',
  submitted: 'success',
  over_time: 'warning',
  missed: 'danger',
};

export function assignmentDetailPage(ctx: RouteContext): Node {
  return async(
    () => api<AssignmentDetail>('admin.assignments.get', { id: ctx.params.id }),
    (a) =>
      page(
        a.title,
        h(
          'p',
          null,
          link('/admin/assignments', '← All assignments'),
          ' · ',
          link(`/admin?assignmentId=${a.id}`, 'Scoring queue for this assignment'),
        ),
        h(
          'p',
          { class: 'meta' },
          `${taskLabel(a.taskType)} · ${a.timeLimitMinutes} minutes · opens ${formatDateTime(a.opensAt)} · closes ${formatDateTime(a.closesAt)}`,
          a.classLabels.length ? ` · ${a.classLabels.join(', ')}` : '',
        ),
        a.pair
          ? h(
              'p',
              null,
              'Full test: the other part is ',
              link(`/admin/assignments/${a.pair.id}`, a.pair.title),
              '. Students get one email with both results.',
            )
          : null,
        h('p', { class: 'prompt-text' }, a.prompt),
        a.hasImage
          ? remoteImage('admin.assignments.image', { id: a.id }, 'Assignment chart')
          : null,
        h('h2', null, 'Students'),
        a.students.length
          ? table(
              ['Student', 'Class', 'Status', 'Submitted', 'Band', ''],
              a.students.map((s) => [
                s.name,
                s.className,
                badge(ASSIGNMENT_STATUS_LABELS[s.status] ?? s.status, STATUS_KIND[s.status]),
                formatDateTime(s.submittedAt),
                formatBand(s.score?.overall ?? null),
                s.essayId && s.essayStatus !== 'draft'
                  ? link(`/admin/score/${s.essayId}`, s.score ? 'View score' : 'Score')
                  : '',
              ]),
            )
          : empty('No students match this assignment.'),
      ),
    'Loading assignment…',
  );
}
