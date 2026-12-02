import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { createKioskSession } from '../src/activity.js';
import { loadConfig } from '../src/config.js';
import { attachLive } from '../src/live.js';
import { createOrder, paymentLifetime } from '../src/orders.js';
import { inspectReceipt, paymentReceiptPath, rupeesToPaisa } from '../src/payment-receipts.js';
import { FakePaymentProvider } from '../src/payments.js';
import { hash } from '../src/security.js';

async function fixture(t, receiptRecognizer) {
  const directory = await mkdtemp(join(tmpdir(), 'kiosk-receipt-test-'));
  const config = loadConfig({ DATA_DIR: directory, APP_SECRET: randomBytes(32).toString('hex'),
    AGENT_TOKEN: randomBytes(32).toString('hex'), ADMIN_USERNAME: 'receipt-admin', ADMIN_PASSWORD: randomBytes(20).toString('hex') });
  const { app, db, maintain } = createApp(config, { receiptRecognizer });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  config.publicOrigin = origin;
  const live = attachLive(server, { db, config });
  const owner = randomBytes(32).toString('base64url');
  const headers = { Origin: origin, Cookie: 'kiosk_browser=' + owner };
  const documentId = randomUUID();
  db.prepare("INSERT INTO documents(id,owner_hash,file_name,page_count,created_at) VALUES (?,?,'notes.pdf',1,?)").run(documentId, hash(owner), Date.now());
  const provider = new FakePaymentProvider(config.appSecret);
  const order = () => createOrder(db, config, provider, { ownerHash: hash(owner), input: { documentId, customerName: 'Receipt test',
    copies: 1, orientation: 'portrait', scaling: 'fit', kiosk: true, sessionId: createKioskSession(db, hash(owner), {}).sessionId } });
  async function upload(target, image, override = headers) {
    const body = new FormData(); body.set('receipt', new Blob([image], { type: 'image/png' }), 'receipt.png');
    const response = await fetch(origin + '/api/payments/' + new URL(target.paymentUrl).pathname.split('/').pop() + '/verify-receipt', { method: 'POST', headers: override, body });
    return { status: response.status, body: await response.json() };
  }
  t.after(async () => {
    live.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    db.close(); await rm(directory, { recursive: true, force: true });
  });
  return { db, config, origin, headers, order, upload, maintain };
}

async function receiptImage(amount = '5.00', reference = 'KIOSK123456789', extra = '') {
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="460"><rect width="100%" height="100%" fill="white"/><g font-family="Arial, sans-serif" font-size="44" fill="black"><text x="50" y="90">Transaction Successful</text><text x="50" y="180">Amount NPR ${amount}</text><text x="50" y="270">Transaction ID: ${reference}</text><text x="50" y="360">${extra}</text></g></svg>`)).png().toBuffer();
}

function paidUpdate(socket, id, kiosk = false) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { socket.off('message', receive); reject(new Error('Payment live update missing.')); }, 5000);
    function receive(bytes) {
      const value = JSON.parse(bytes.toString());
      const order = kiosk ? value.order : value;
      if (order?.id === id && order.paymentStatus === 'TEST_PAID') { clearTimeout(timeout); socket.off('message', receive); resolve(order); }
    }
    socket.on('message', receive);
  });
}

test('receipt amounts use exact integer paisa and ambiguous, failed or unclear text never verifies', () => {
  assert.equal(rupeesToPaisa('1,234.56'), 123456);
  assert.equal(rupeesToPaisa('1,23,456.78'), 12345678);
  assert.equal(rupeesToPaisa('0.01'), 1);
  for (const amount of ['5.001', '-5.00', '1,23.00', '5e2', 'Infinity', '0', '9007199254740993']) assert.equal(rupeesToPaisa(amount), null);
  const text = 'Transaction Successful\nAmount NPR 5.00\nTransaction ID: ABC123456';
  assert.equal(inspectReceipt({ text, confidence: 99 }, 500).error, undefined);
  for (const source of [text.replace('Successful', 'Unsuccessful'), text + '\nTotal NPR 10.00', text.replace('ABC123456', '???'),
    text.replace('Transaction ID: ABC123456', 'Reference code: ABC123456'), text.replace('ABC123456', 'ABC123 456')]) assert.ok(inspectReceipt({ text: source, confidence: 99 }, 500).error);
  assert.ok(inspectReceipt({ text, confidence: 30 }, 500).error);
});

test('real offline OCR API verifies receipts, broadcasts one queued job, and rejects wrong amounts and duplicate images/IDs', { timeout: 90_000 }, async t => {
  const f = await fixture(t);
  const first = f.order();
  const privateUrl = new URL(first.statusUrl);
  const kiosk = new WebSocket(f.origin.replace('http', 'ws') + '/ws/kiosk', { headers: { Origin: f.origin } });
  const orderFeed = new WebSocket(f.origin.replace('http', 'ws') + '/ws' + privateUrl.pathname + privateUrl.search, { headers: { Origin: f.origin } });
  t.after(() => { kiosk.terminate(); orderFeed.terminate(); });
  await Promise.all([once(kiosk, 'open'), once(orderFeed, 'open')]);
  const kioskPaid = paidUpdate(kiosk, first.id, true);
  const privatePaid = paidUpdate(orderFeed, first.id);
  const image = await receiptImage();
  const accepted = await f.upload(first, image);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.paymentStatus, 'TEST_PAID');
  assert.equal((await kioskPaid).printStatus, 'QUEUED');
  assert.equal((await privatePaid).printStatus, 'QUEUED');
  assert.equal((await f.upload(first, image)).body.paymentStatus, 'TEST_PAID');
  const replay = await fetch(f.origin + '/api' + new URL(first.paymentUrl).pathname.replace('/pay/', '/payments/') + '/simulate', {
    method: 'POST', headers: { Origin: f.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ outcome: 'success' }),
  });
  assert.equal(replay.status, 200);
  assert.equal(f.db.prepare('SELECT count(*) AS count FROM print_jobs').get().count, 1);
  const mismatchOrder = f.order();
  const mismatch = await f.upload(mismatchOrder, await receiptImage('6.00', 'WRONG12345678'));
  assert.equal(mismatch.status, 422, JSON.stringify(mismatch.body));
  assert.equal(mismatch.body.ocrFailed, true);
  const duplicateOrder = f.order();
  const duplicateImage = await f.upload(duplicateOrder, image);
  assert.equal(duplicateImage.status, 409);
  const duplicateId = await f.upload(duplicateOrder, await receiptImage('5.00', 'KIOSK123456789', 'Different screenshot'));
  assert.equal(duplicateId.status, 409, JSON.stringify(duplicateId.body));
  assert.equal(duplicateId.body.ocrFailed, true);
  assert.equal(f.db.prepare('SELECT count(*) AS count FROM print_jobs').get().count, 1);
  for (const order of [mismatchOrder, duplicateOrder]) assert.equal(f.db.prepare('SELECT payment_status FROM orders WHERE id = ?').get(order.id).payment_status, 'PENDING');
  const saved = f.db.prepare('SELECT receipt_reference_hash,receipt_image_hash FROM payments WHERE order_id = ?').get(first.id);
  assert.match(saved.receipt_reference_hash, /^[a-f0-9]{64}$/);
  assert.match(saved.receipt_image_hash, /^[a-f0-9]{64}$/);
  assert.ok(f.db.prepare("SELECT count(*) AS count FROM audit_logs WHERE action = 'PAYMENT_RECEIPT_REJECTED'").get().count >= 3);
});

test('manual receipt approval requires admin inspection, protects image access and keeps duplicate/expiry/retention protections', async t => {
  const f = await fixture(t, async () => ({ text: 'Unclear screenshot', confidence: 15 }));
  const order = f.order();
  const image = await receiptImage();
  const unauthenticated = await f.upload(order, image, { Origin: f.origin });
  assert.equal(unauthenticated.status, 403);
  const rejected = await f.upload(order, image);
  assert.equal(rejected.status, 422);
  assert.ok(rejected.body.receiptId);
  const imagePath = paymentReceiptPath(f.config, rejected.body.receiptId);
  await access(imagePath);
  const imageUrl = f.origin + `/api/admin/orders/${order.id}/payment-receipts/${rejected.body.receiptId}`;
  assert.equal((await fetch(imageUrl)).status, 401);
  const approveUrl = f.origin + '/api/admin/orders/' + order.id + '/approve-receipt';
  const input = { receiptId: rejected.body.receiptId, amount: 500, transactionReference: 'MANUAL123456', confirmed: true };
  assert.equal((await fetch(approveUrl, { method: 'POST', headers: { Origin: f.origin, 'Content-Type': 'application/json' }, body: JSON.stringify(input) })).status, 401);
  const login = await fetch(f.origin + '/api/admin/login', { method: 'POST', headers: { Origin: f.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: f.config.adminUsername, password: f.config.adminPassword }) });
  const admin = { Origin: f.origin, Cookie: login.headers.get('set-cookie').split(';')[0], 'Content-Type': 'application/json' };
  assert.equal((await fetch(imageUrl, { headers: admin })).headers.get('content-type'), 'image/png');
  async function approve(body = input) { return fetch(approveUrl, { method: 'POST', headers: admin, body: JSON.stringify(body) }); }
  assert.equal((await approve({ ...input, amount: 501 })).status, 400);
  assert.equal((await approve()).status, 200);
  assert.equal((await approve()).status, 200);
  assert.equal(f.db.prepare('SELECT count(*) AS count FROM print_jobs').get().count, 1);
  f.db.prepare('UPDATE payment_receipts SET created_at = ?').run(Date.now() - 48 * 3_600_000);
  f.db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(Date.now() - 48 * 3_600_000, order.id);
  await f.maintain();
  await access(imagePath); // Active paid jobs retain their files.
  f.db.prepare("UPDATE orders SET print_status = 'COMPLETED', updated_at = ? WHERE id = ?").run(Date.now() - 48 * 3_600_000, order.id);
  await f.maintain();
  await assert.rejects(access(imagePath));
  assert.equal((await fetch(imageUrl, { headers: admin })).status, 404);
  assert.ok(f.db.prepare('SELECT receipt_reference_hash FROM payments WHERE order_id = ?').get(order.id).receipt_reference_hash);
  assert.equal((await f.upload(f.order(), image)).status, 409); // Removing the image never removes the duplicate claim.
  const expired = f.order();
  f.db.prepare('UPDATE payments SET created_at = ? WHERE order_id = ?').run(Date.now() - paymentLifetime - 1, expired.id);
  const result = await f.upload(expired, await receiptImage('5.00', 'EXPIRED123456'));
  assert.equal(result.status, 409);
  assert.equal(result.body.ocrFailed, true);
});

test('receipt approval rolls back every release field when job creation fails', async t => {
  const f = await fixture(t, async () => ({ text: 'Transaction Successful\nAmount NPR 5.00\nTransaction ID: ATOMIC123456', confidence: 99 }));
  const order = f.order();
  f.db.exec("CREATE TRIGGER reject_receipt_job BEFORE INSERT ON print_jobs BEGIN SELECT RAISE(ABORT, 'test job failure'); END");
  const result = await f.upload(order, await receiptImage());
  assert.equal(result.status, 422);
  const payment = f.db.prepare('SELECT * FROM payments WHERE order_id = ?').get(order.id);
  assert.equal(payment.status, 'PENDING');
  assert.equal(payment.receipt_reference_hash, null);
  assert.equal(payment.receipt_image_hash, null);
  assert.equal(payment.receipt_number, null);
  assert.equal(f.db.prepare('SELECT count(*) AS count FROM print_jobs').get().count, 0);
  assert.equal(f.db.prepare('SELECT status FROM payment_receipts WHERE id = ?').get(result.body.receiptId).status, 'REVIEW');
});
