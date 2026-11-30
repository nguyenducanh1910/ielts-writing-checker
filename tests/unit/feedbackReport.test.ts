import { describe, expect, it } from 'vitest';
import { readZipEntry } from '../../src/ui/docx';
import {
  buildDocx,
  reportFileName,
  reportHtml,
  type ReportData,
} from '../../src/ui/feedbackReport';

const body =
  'Nowadays, many people believes that technology make our life easier.\nIn my opinion, this trends has risks & <costs>.';
const at = (t: string) => ({ start: body.indexOf(t), end: body.indexOf(t) + t.length });
const data: ReportData = {
  studentName: 'Nguyễn Khánh Ngọc',
  className: 'IELTS 11',
  taskType: 'task2',
  prompt: 'Some people think technology makes life easier.',
  submittedAt: '2026-11-29T10:00:00Z',
  body,
  overall: 6,
  criteria: { task: 6, coherence: 6.5, lexical: 6, grammar: 5.5 },
  feedback: {
    task: 'Bài **trả lời đủ** các phần.\n- Ý 1 rõ',
    coherence: 'Mạch lạc khá.',
    lexical: '',
    grammar: '## Lỗi chính\nChia động từ.',
  },
  generalComment: 'Bài khá tốt.',
  errors: [
    {
      category: 'Plurals and countability',
      excerpt: 'this trends',
      ...at('this trends'),
      correction: 'this trend',
      note: '',
    },
    {
      category: 'Subject-verb agreement',
      excerpt: 'people believes',
      ...at('people believes'),
      correction: 'people believe',
      note: 'Chủ ngữ số nhiều',
    },
  ],
};

describe('detailed feedback form download', () => {
  it('builds a Word file with the scores, comments, marked essay and numbered errors', async () => {
    const zip = buildDocx(data);
    const xml = new TextDecoder().decode((await readZipEntry(zip, 'word/document.xml'))!);
    for (const text of [
      'Nguyễn Khánh Ngọc (IELTS 11)',
      'Overall band: 6.0',
      'Grammatical Range and Accuracy',
      '5.5',
      'trả lời đủ',
      'Chia động từ.',
      'No feedback for this criterion.',
      'risks &amp; &lt;costs&gt;.',
      'people believe',
      'Chủ ngữ số nhiều',
    ])
      expect(xml).toContain(text);
    expect(xml).toContain('<w:highlight w:val="yellow"/>');
    // Errors are numbered in essay order: "people believes" (1) comes before "this trends" (2)
    expect(xml.indexOf('>1. <')).toBeLessThan(xml.indexOf('Subject-verb agreement'));
    expect(xml.indexOf('Subject-verb agreement')).toBeLessThan(xml.indexOf('Plurals and'));
    expect(await readZipEntry(zip, '[Content_Types].xml')).not.toBeNull();
  });

  it('makes the same form as a page to print to PDF, and a clean file name', () => {
    const html = reportHtml(data, 'x');
    expect(html).toContain('<mark>people believes</mark>');
    expect(html).toContain('<li>Ý 1 rõ</li>');
    expect(html).toContain('risks &amp; &lt;costs&gt;.');
    expect(reportFileName(data)).toBe('Nhan xet Writing - Nguyễn Khánh Ngọc - Task 2 - 29-11-2026');
  });
});
