import { describe, expect, it } from 'vitest';
import { createTestApp } from '../helpers';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('full Writing test (Task 1 + Task 2) assigned in the app', () => {
  it('creates two linked tests, emails once and sends both results in one email', () => {
    const app = createTestApp();
    const admin = app.login('admin@example.com');
    const an = app.login('demo.an@example.com');
    const config = app.call('config.get');
    const ielts5 = config.classes.find((c: any) => c.label === 'IELTS 5').id;
    const now = app.svc.now();
    const before = app.svc.mail.outbox.length;
    const base = {
      title: 'Mock test',
      taskType: 'full',
      classIds: [ielts5],
      studentIds: [],
      opensAt: now.toISOString(),
      closesAt: new Date(now.getTime() + 86400000).toISOString(),
      emailStudents: true,
    };
    // Each part is checked on its own
    const bad = app.raw(
      'admin.assignments.create',
      { ...base, task1: { prompt: 'x' }, task2: {} },
      admin,
    );
    expect(bad.ok).toBe(false);
    expect(Object.keys((bad as any).error.fields)).toEqual(
      expect.arrayContaining([
        'task1.prompt',
        'task1.image',
        'task1.diagramType',
        'task2.prompt',
        'task2.topicId',
      ]),
    );

    const created = app.call(
      'admin.assignments.create',
      {
        ...base,
        task1: {
          diagramType: 'static',
          prompt: 'The chart shows spending in 2002.',
          image: { base64: PNG, mimeType: 'image/png' },
          timeLimitMinutes: 20,
        },
        task2: {
          topicId: config.topics[0].id,
          essayType: 'discussion',
          prompt: 'Discuss both views and give your opinion.',
          timeLimitMinutes: 40,
        },
      },
      admin,
    );
    expect(created.emails).toEqual({ sent: 1 });
    const notice = app.svc.mail.outbox.slice(before);
    expect(notice).toHaveLength(1);
    expect(notice[0]!.text).toContain('Task 1 + Task 2');
    expect(notice[0]!.text).toContain('60');

    const d1 = app.call('admin.assignments.get', { id: created.id }, admin);
    expect(d1.title).toBe('Mock test – Task 1 Academic');
    expect(d1.pair).toMatchObject({ id: created.pairId, title: 'Mock test – Task 2' });
    expect(
      app
        .call('assignments.mine', {}, an)
        .map((a: any) => a.taskType)
        .sort(),
    ).toEqual(['task1_academic', 'task2']);

    const e1 = app.call('assignments.start', { id: created.id }, an);
    app.call('essays.submit', { id: e1.id, body: 'The chart shows how much people spent.' }, an);
    const e2 = app.call('assignments.start', { id: created.pairId }, an);
    app.call('essays.submit', { id: e2.id, body: 'Some people think so, others disagree.' }, an);

    const send = (id: string) =>
      app.call(
        'admin.saveScore',
        {
          essayId: id,
          scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
          errors: [],
          submit: true,
        },
        admin,
      );
    expect(send(e1.id).email).toBe('held'); // waits for Task 2
    const mid = app.svc.mail.outbox.length;
    send(e2.id);
    const results = app.svc.mail.outbox.slice(mid);
    expect(results).toHaveLength(1);
    expect(results[0]!.text).toContain('Overall Writing band');
  });

  it('does not hold Task 1 when the student never hands in Task 2', () => {
    const app = createTestApp();
    const admin = app.login('admin@example.com');
    const an = app.login('demo.an@example.com');
    const config = app.call('config.get');
    const ielts5 = config.classes.find((c: any) => c.label === 'IELTS 5').id;
    const now = app.svc.now();
    const created = app.call(
      'admin.assignments.create',
      {
        title: 'Mock test 2',
        taskType: 'full',
        classIds: [ielts5],
        opensAt: now.toISOString(),
        closesAt: new Date(now.getTime() + 86400000).toISOString(),
        task1: {
          diagramType: 'static',
          prompt: 'The chart shows spending in 2002.',
          image: { base64: PNG, mimeType: 'image/png' },
        },
        task2: {
          topicId: config.topics[0].id,
          essayType: 'discussion',
          prompt: 'Discuss both views and give your opinion.',
        },
      },
      admin,
    );
    const e1 = app.call('assignments.start', { id: created.id }, an);
    app.call('essays.submit', { id: e1.id, body: 'The chart shows how much people spent.' }, an);
    app.call('assignments.start', { id: created.pairId }, an); // started, not handed in
    const res = app.call(
      'admin.saveScore',
      {
        essayId: e1.id,
        scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
        errors: [],
        submit: true,
      },
      admin,
    );
    expect(res.email).toBe('sent');
  });
});
