import { test, expect } from '@playwright/test';

// Deterministic failures and print states complement the real API staff flow in browser.spec.js.
async function adminFixture(page, { loggedIn = true } = {}) {
  const state = {
    loggedIn, requests: [], failOrders: false, conflict: false,
    printer: { queue: 'School_A4', status: 'IDLE', reasons: [], lastSeen: new Date().toISOString(), activeJobs: 2 },
    settings: { schoolName: 'Test School', pricePerPage: 525, maxCopies: 10, maxFileMb: 20, maxPages: 100, retentionHours: 24 },
    orders: Array.from({ length: 28 }, (_, index) => ({
      id: 'admin-order-' + String(index + 1).padStart(3, '0'), customerName: 'Student ' + (index + 1),
      fileName: 'class-notes.pdf', createdAt: '2026-11-20T04:00:00.000Z', printablePages: 3, copies: 2,
      pricePerPage: 525, total: 3150, paperSize: 'A4', printingMode: 'BLACK_AND_WHITE', orientation: 'landscape',
      pageRanges: '1-3', scaling: 'custom', scalePercent: 90, paymentStatus: 'TEST_PAID',
      printStatus: index < 2 ? 'FAILED' : 'QUEUED', retrySafe: index === 0,
      paymentReference: 'TEST-REFERENCE-' + index, printError: index < 2 ? 'Printer unavailable' : null,
    })),
  };
  await page.route('**/api/admin/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = request.postDataJSON();
    state.requests.push({ path, method: request.method(), params: Object.fromEntries(url.searchParams), body });
    const reply = (data, status = 200) => route.fulfill({ status, json: data });
    if (path.endsWith('/login')) {
      if (body.password !== 'correct-password') return reply({ error: 'Incorrect username or password.' }, 401);
      state.loggedIn = true;
      return reply({ username: 'staff', role: 'ADMIN' });
    }
    if (!state.loggedIn) return reply({ error: 'Sign in to continue.' }, 401);
    if (path.endsWith('/session')) return reply({ username: 'staff', role: 'ADMIN' });
    if (path.endsWith('/logout')) { state.loggedIn = false; return reply({ ok: true }); }
    if (path.endsWith('/overview')) return reply({
      totalOrders: 28, testPaid: 28, failedPayments: 0, testAmount: 88200,
      pendingJobs: 26, completedJobs: 0, unconfirmedJobs: 0, failedJobs: 2, printer: state.printer,
    });
    if (path.endsWith('/orders')) {
      if (state.failOrders) { state.failOrders = false; return reply({ error: 'Orders temporarily unavailable.' }, 503); }
      const p = url.searchParams;
      const orders = state.orders.filter(order => (!p.get('q') || (order.id + order.customerName).toLowerCase().includes(p.get('q').toLowerCase()))
        && (!p.get('paymentStatus') || order.paymentStatus === p.get('paymentStatus'))
        && (!p.get('printStatus') || order.printStatus === p.get('printStatus'))
        && (!p.get('from') || order.createdAt.slice(0, 10) >= p.get('from'))
        && (!p.get('to') || order.createdAt.slice(0, 10) <= p.get('to')));
      const offset = Number(p.get('offset') || 0);
      return reply({ total: orders.length, orders: orders.slice(offset, offset + Number(p.get('limit') || 25)) });
    }
    if (/\/jobs\/[^/]+\/(retry|cancel)$/.test(path)) {
      const order = state.orders.find(order => order.id === path.split('/').at(-2));
      if (state.conflict) {
        order.printStatus = 'SUBMITTED_TO_PRINTER'; order.retrySafe = false;
        return reply({ error: 'This job has already reached the printer.' }, 409);
      }
      order.printStatus = path.endsWith('/retry') ? 'QUEUED' : 'CANCELLED'; order.retrySafe = false;
      return reply(order);
    }
    if (/\/orders\/[^/]+$/.test(path)) {
      const order = state.orders.find(order => order.id === path.split('/').at(-1));
      return reply({ ...order,
        attempts: [{ id: 'attempt-1', attemptNumber: 1, status: 'FAILED', queue: 'School_A4', cupsId: null,
          error: 'Printer unavailable', createdAt: order.createdAt, updatedAt: order.createdAt }],
        events: [{ action: 'PRINT_FAILED', actor: 'agent', detail: { reason: 'Printer unavailable', attemptId: 'attempt-1' }, createdAt: order.createdAt }],
      });
    }
    if (path.endsWith('/printer/test')) return reply({ jobId: 'test-page-1' }, 201);
    if (path.endsWith('/printer')) {
      if (request.method() === 'PATCH') state.printer.queue = body.queue;
      return reply(state.printer);
    }
    if (path.endsWith('/settings')) {
      if (request.method() === 'PATCH') state.settings = { ...state.settings, ...body };
      return reply(state.settings);
    }
    if (path.endsWith('/reports')) return reply({
      daily: [{ period: '2026-11-20', orders: 28, pages: 168, copies: 56, failedJobs: 2, testAmount: 88200 }],
      monthly: [{ period: '2026-11', orders: 28, pages: 168, copies: 56, failedJobs: 2, testAmount: 88200 }],
      totalPages: 168, totalCopies: 56, failedJobs: 2, testAmount: 88200,
    });
    return reply({ error: 'Unexpected admin endpoint: ' + path }, 404);
  });
  return state;
}

const navigation = page => page.getByRole('navigation', { name: 'Administrator sections' });
const selectSection = (page, name) => navigation(page).getByRole('button', { name, exact: true }).click();
async function signIn(page, password = 'correct-password') {
  await page.getByLabel('Username').fill('staff');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function noPageOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('cookie session guard handles login, reload, expiry and logout', async ({ page }, testInfo) => {
  const state = await adminFixture(page, { loggedIn: false });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Administrator sign in' })).toBeVisible();
  expect(state.requests.some(request => request.path.endsWith('/overview'))).toBe(false);
  await signIn(page, 'wrong-password');
  await expect(page.getByRole('alert')).toContainText('Incorrect username or password.');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Print queue', exact: true })).toBeVisible();
  await expect(page.getByText('School_A4', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('admin-overview.png'), fullPage: true });
  state.loggedIn = false;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Administrator sign in' })).toBeVisible();
  await expect(page.getByText('Your session has expired.', { exact: false })).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
  await signIn(page);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Administrator sign in' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Administrator sign in' })).toBeVisible();
  await noPageOverflow(page);
});

test('orders combine all filters, paginate, reset and recover from errors', async ({ page }) => {
  const state = await adminFixture(page);
  await page.goto('/admin#orders');
  await expect(page.getByRole('heading', { name: '28 orders' })).toBeVisible();
  await page.getByLabel('Rows per page').selectOption('10');
  await expect(page.getByText('1–10 of 28', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('11–20 of 28', { exact: true })).toBeVisible();
  expect(state.requests.at(-1).params.offset).toBe('10');
  await page.getByLabel('Order ID or customer').fill('Student');
  await page.getByLabel('From date').fill('2026-11-01');
  await page.getByLabel('To date').fill('2026-11-30');
  await page.getByRole('combobox', { name: 'Payment status', exact: true }).selectOption('TEST_PAID');
  await page.getByRole('combobox', { name: 'Print status', exact: true }).selectOption('FAILED');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('heading', { name: '2 orders' })).toBeVisible();
  expect(state.requests.at(-1).params).toEqual({ q: 'Student', from: '2026-11-01', to: '2026-11-30', paymentStatus: 'TEST_PAID', printStatus: 'FAILED', limit: '10', offset: '0' });
  await page.getByRole('combobox', { name: 'Print status', exact: true }).selectOption('PENDING_PAYMENT');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByText('No matching orders.')).toBeVisible();
  state.failOrders = true;
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByRole('alert')).toContainText('Orders temporarily unavailable.');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: '28 orders' })).toBeVisible();
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await skip.focus();
  await skip.click();
  await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
  await noPageOverflow(page);
});

test('order modal traps focus, shows history, and enforces safe retry and cancel', async ({ page }, testInfo) => {
  await adminFixture(page);
  await page.goto('/admin#orders');
  const unsafe = page.getByRole('button', { name: 'admin-order-002', exact: true });
  await unsafe.click();
  const dialog = page.getByRole('dialog', { name: 'Order details' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Print settings snapshot' })).toBeVisible();
  await expect(dialog.getByText('90%', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Queue: School_A4')).toBeVisible();
  await dialog.getByText('Event details', { exact: true }).click();
  await expect(dialog.locator('pre')).toContainText('attempt-1');
  await expect(dialog.getByText('By agent')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('admin-order-modal.png') });
  await expect(dialog.getByRole('button', { name: 'Retry print job' })).toHaveCount(0);
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('dialog'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(unsafe).toBeFocused();
  await page.getByRole('button', { name: 'admin-order-001', exact: true }).click();
  await dialog.getByRole('button', { name: 'Retry print job', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirm retry', exact: true }).click();
  await expect(dialog.getByText('Retry queued.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Retry print job' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel print job' }).click();
  await dialog.getByRole('button', { name: 'Confirm cancel', exact: true }).click();
  await expect(dialog.getByText('Print job cancelled.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel print job' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close order details' }).click();
  await noPageOverflow(page);
});

test('a job action conflict refreshes state and removes unavailable actions', async ({ page }) => {
  const state = await adminFixture(page);
  state.conflict = true;
  await page.goto('/admin#orders');
  await page.getByRole('button', { name: 'admin-order-001', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Retry print job', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirm retry', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('This job has already reached the printer.');
  await expect(dialog.getByRole('button', { name: 'Retry print job' })).toHaveCount(0);
});

test('printer, paisa settings, reports and access QR use their API contracts', async ({ page }) => {
  const state = await adminFixture(page);
  await page.goto('/admin#printer');
  await page.getByLabel('CUPS queue name').fill('Library_A4');
  await expect(page.getByRole('button', { name: 'Queue test page' })).toBeDisabled();
  await page.getByRole('button', { name: 'Save printer' }).click();
  await expect(page.getByText('Library_A4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Queue test page' }).click();
  await expect(page.getByText('Test page queued.', { exact: false })).toBeVisible();
  expect(state.requests.find(request => request.method === 'PATCH').body).toEqual({ queue: 'Library_A4' });
  await selectSection(page, 'Settings');
  await expect(page.getByLabel('Price per page (NPR)')).toHaveValue('5.25');
  await page.getByLabel('Price per page (NPR)').fill('7.29');
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await expect(page.getByText('Settings saved.', { exact: true })).toBeVisible();
  expect(state.settings.pricePerPage).toBe(729);
  await page.getByLabel('School name', { exact: true }).fill('Unsaved change');
  await page.getByRole('button', { name: 'Reset changes' }).click();
  await expect(page.getByLabel('School name', { exact: true })).toHaveValue('Test School');
  await selectSection(page, 'Reports');
  await page.getByLabel('From date').fill('2026-11-01');
  await page.getByLabel('To date').fill('2026-11-30');
  await page.getByRole('button', { name: 'Apply dates' }).click();
  await expect(page.getByRole('heading', { name: 'Daily activity' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Monthly activity' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Export CSV' })).toHaveAttribute('href', '/api/admin/reports.csv?from=2026-11-01&to=2026-11-30');
  // The real-session staff test verifies the CSV download; this fixture checks its applied date range.
  expect(state.requests.filter(request => request.path.endsWith('/reports')).at(-1).params)
    .toEqual({ from: '2026-11-01', to: '2026-11-30' });
  await selectSection(page, 'Payments');
  await expect(page.getByRole('combobox', { name: 'Payment status', exact: true })).toHaveValue('TEST_PAID');
  await selectSection(page, 'Print jobs');
  await expect(page.getByRole('combobox', { name: 'Print status', exact: true })).toHaveValue('QUEUED');
  let failQr = true;
  await page.route('**/api/kiosk/qr*', route => {
    if (failQr) return route.abort();
    return route.continue();
  });
  await selectSection(page, 'Kiosk access');
  // A fresh document avoids reusing the decoded QR from the printer view.
  await page.reload();
  await expect(page.getByText('Could not load the access QR.')).toBeVisible();
  failQr = false;
  await page.getByRole('button', { name: 'Reload QR' }).click();
  await expect(page.getByAltText('Permanent kiosk access QR')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download access QR' })).toHaveAttribute('href', '/api/kiosk/qr');
  await expect(page.locator('main a[href="/printer"]')).toBeVisible();
  await expect(page.locator('main a[href="/kiosk"]')).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Kiosk access', exact: true })).toBeVisible();
  await noPageOverflow(page);
});
