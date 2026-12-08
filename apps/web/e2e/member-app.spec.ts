import { type Browser, type Page, expect, test } from '@playwright/test';

/**
 * Phase 5 happy path, across two browsers: the front desk invites a member to the app, the
 * member signs up, sees their membership and check-in code, asks to renew and messages the gym;
 * the desk sells the renewal and replies; the member finds both in their app inbox.
 */
test.describe.configure({ mode: 'serial' });

const STAFF_EMAIL = 'owner@irontemple.test';
const STAFF_PASSWORD = process.env.E2E_PASSWORD!;
const MEMBER_PASSWORD = 'Member-Pass-2026';

const run = Date.now().toString().slice(-7);
const memberName = `Meera Kulkarni ${run}`;
const memberEmail = `meera.${run}@example.com`;

let staff: Page;
let member: Page;
let memberId: string;

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/v1/auth/login')),
    page.getByRole('button', { name: 'Sign in' }).click(),
  ]);
  expect(res.status(), await res.text()).toBe(200);
}

async function newPage(browser: Browser, mobile: boolean) {
  const context = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  return context.newPage();
}

test.beforeAll(async ({ browser }) => {
  staff = await newPage(browser, false);
  member = await newPage(browser, true);
});

test.afterAll(async () => {
  await staff.context().close();
  await member.context().close();
});

test('front desk registers a member and invites them to the app', async () => {
  await signIn(staff, STAFF_EMAIL, STAFF_PASSWORD);
  await expect(staff).toHaveURL(/\/dashboard/);

  // Arrange through the API as the signed-in owner: a member with a paid Monthly membership.
  const session = await (await staff.request.get('/api/v1/auth/session')).json();
  const headers = { 'X-CSRF-Token': session.csrfToken as string };
  const { items: branches } = await (await staff.request.get('/api/v1/branches')).json();
  const { items: plans } = await (await staff.request.get('/api/v1/plans')).json();
  const branch = branches.find((b: { name: string }) => b.name === 'Andheri West');
  const monthly = plans.find((p: { name: string }) => p.name === 'Monthly');
  const created = await staff.request.post('/api/v1/members', {
    headers,
    data: {
      fullName: memberName,
      phone: `98${run}0`.slice(0, 10),
      email: memberEmail,
      homeBranchId: branch.id,
      sale: { planId: monthly.id, payment: { amount: monthly.price, method: 'CASH' } },
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  memberId = (await created.json()).member.id;

  await staff.goto(`/members/${memberId}`);
  await staff.getByRole('button', { name: 'Invite to app' }).click();
  const link = staff.getByRole('textbox', { name: 'Invite link' });
  await expect(link).toHaveValue(/\/invite\//);

  // The member opens the link on their phone and sets a password.
  await member.goto(await link.inputValue());
  await expect(member.getByRole('heading', { name: 'Join Iron Temple Fitness' })).toBeVisible();
  await member.getByLabel('Password', { exact: true }).fill(MEMBER_PASSWORD);
  await member.getByLabel('Confirm password').fill(MEMBER_PASSWORD);
  await member.getByRole('button', { name: 'Create account' }).click();

  await expect(member).toHaveURL(/\/me$/);
  await expect(member.getByRole('heading', { name: 'Hi Meera' })).toBeVisible();
  await expect(member.getByText('Monthly').first()).toBeVisible();
  await expect(member.getByText(/You can check in at Andheri West today/)).toBeVisible();
});

test('member sees a check-in code and is kept out of the staff app', async () => {
  await member.goto('/me/card');
  await expect(member.getByLabel(`Check-in code for ${memberName}`)).toBeVisible();

  await member.goto('/dashboard');
  await expect(member).toHaveURL(/\/me$/);
  const res = await member.request.get('/api/v1/members');
  expect(res.status()).toBe(403);
});

test('member asks to renew; the desk sells it and the member is told', async () => {
  await member.goto('/me/renew');
  await member.locator('label', { hasText: 'Quarterly' }).click();
  await member.getByLabel('Note for the desk (optional)').fill('Please start it when this month ends.');
  await member.getByRole('button', { name: 'Send request' }).click();
  await expect(member.getByText('You asked to renew with Quarterly')).toBeVisible();

  await staff.goto('/requests');
  const row = staff.getByRole('row', { name: new RegExp(memberName) });
  await expect(row).toContainText('Quarterly');
  await row.getByRole('button', { name: 'Sell membership' }).click();
  const dialog = staff.getByRole('dialog', { name: 'Renew membership' });
  await expect(dialog.getByRole('combobox', { name: /Plan/ })).toHaveValue(/.+/);
  await expect(dialog.getByText('Quarterly (3 months)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Renew' }).click();
  // Taking the payment opens the receipt, as any sale does.
  await expect(staff).toHaveURL(/\/payments\/[^/]+\/receipt/);

  await staff.goto('/requests');
  await expect(staff.getByText('No renewal requests waiting')).toBeVisible();

  await member.goto('/me/notifications');
  await expect(member.getByText('Membership renewed')).toBeVisible();
  await expect(member.getByText(/Quarterly runs from/)).toBeVisible();
});

test('member messages the gym and reads the reply', async () => {
  await member.goto('/me/support');
  await member.getByRole('button', { name: 'Message the gym' }).first().click();
  await member.getByRole('textbox', { name: 'Subject', exact: true }).fill('Locker 12 will not lock');
  await member.getByRole('textbox', { name: 'Message', exact: true }).fill('The key turns but the door stays open.');
  await member.getByRole('button', { name: 'Send' }).click();
  await expect(member).toHaveURL(/\/me\/support\/[^/]+$/);
  await expect(member.getByText('Waiting for the gym')).toBeVisible();

  await staff.goto('/requests');
  await staff.getByRole('tab', { name: /Support/ }).click();
  await staff.getByRole('button', { name: /Locker 12 will not lock/ }).click();
  const dialog = staff.getByRole('dialog', { name: 'Locker 12 will not lock' });
  await expect(dialog.getByText('Needs reply')).toBeVisible();
  await dialog.getByPlaceholder('Write a reply').fill('Fixed this afternoon. Sorry about that!');
  await dialog.getByLabel('Mark as resolved').check();
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText('Resolved', { exact: true })).toBeVisible();

  await member.goto('/me/notifications');
  await expect(member.getByText('Reply: Locker 12 will not lock')).toBeVisible();
  await expect(member.getByText('Fixed this afternoon. Sorry about that!')).toBeVisible();
});
