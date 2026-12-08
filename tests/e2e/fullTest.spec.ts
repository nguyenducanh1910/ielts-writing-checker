// Full Writing test: the assignment form creates linked Task 1 and Task 2 tests.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const API = 'http://localhost:8788';

async function post(page: Page, action: string, payload: unknown, token?: string) {
  const res = await page.request.post(`${API}/`, {
    headers: { 'Content-Type': 'text/plain' },
    data: JSON.stringify({ action, payload, token }),
  });
  const body = (await res.json()) as { ok: boolean; data: any };
  expect(body.ok, action).toBe(true);
  return body.data;
}

async function loginLink(page: Page, email: string): Promise<string> {
  await post(page, 'auth.requestLink', { email });
  const { link } = (await (
    await page.request.get(`${API}/__test/login-link?email=${email}`)
  ).json()) as { link: string };
  return link;
}

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('the teacher assigns Task 1 + Task 2 as one full test', async ({ page }) => {
  await page.request.get(`${API}/__test/reset`);
  await page.goto(await loginLink(page, 'admin@example.com'));
  await expect(page.getByRole('heading', { name: /^Chào/ })).toBeVisible();
  await page.goto('#/admin/assignments/new');
  await page.getByLabel('Title').fill('Mock test writing');
  await page.getByLabel('Task type').selectOption('full');
  const t1 = page.getByRole('group', { name: 'Task 1 Academic' });
  const t2 = page.getByRole('group', { name: 'Task 2', exact: true });
  await t1.getByLabel('Diagram type').selectOption('static');
  await t1.getByLabel('Task 1 prompt').fill('The chart shows spending in 2002.');
  await t1.getByLabel(/Chart image/).setInputFiles({
    name: 'chart.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG, 'base64'),
  });
  await t2.getByLabel('Topic').selectOption({ index: 1 });
  await t2.getByLabel('Essay type').selectOption({ index: 1 });
  await t2.getByLabel('Task 2 prompt').fill('Discuss both views and give your opinion.');
  await expect(page.getByLabel('Task 1 time (minutes)')).toHaveValue('20');
  await expect(page.getByLabel('Time limit (minutes)')).toBeHidden();
  await page.getByRole('checkbox', { name: 'IELTS 5' }).check();
  await page.screenshot({ path: 'test-results/full-test-form.png', fullPage: true });
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
  await page.getByRole('button', { name: 'Create assignment' }).click();
  await expect(
    page.getByRole('heading', { name: 'Mock test writing – Task 1 Academic' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Mock test writing – Task 2' }).click();
  await expect(page.getByRole('heading', { name: 'Mock test writing – Task 2' })).toBeVisible();
  // Both show up on Lớp học › Tổng quan with the Classroom assignments, linked to their status page
  await page.goto('#/lop');
  const cards = page.getByTestId('web-assignment');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Web Writing');
  await expect(cards.first()).toContainText('IELTS 5'); // the class it was given to
  await expect(cards.first()).toContainText('chưa làm');
  await page.screenshot({ path: 'test-results/overview-web-assignments.png', fullPage: true });
  await cards
    .filter({ hasText: 'Mock test writing – Task 2' })
    .getByRole('link', { name: 'Xem từng học viên' })
    .click();
  await expect(page.getByRole('heading', { name: 'Mock test writing – Task 2' })).toBeVisible();
});
