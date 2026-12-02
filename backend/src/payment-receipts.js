import { randomUUID } from 'node:crypto';
import { readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { audit, transact } from './db.js';
import { paymentLifetime, releaseTestPayment, settings } from './orders.js';
import { hash, HttpError } from './security.js';

export class ReceiptError extends HttpError {
  constructor(status, message) { super(status, message); this.ocrFailed = true; }
}

export function rupeesToPaisa(value) {
  if (typeof value !== 'string' || !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replaceAll(',', '').split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return amount > 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}

export function normalizeReceiptReference(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9\s-]{5,79}$/i.test(value.trim())) return null;
  const result = value.trim().toUpperCase().replace(/[\s-]/g, '');
  return result.length >= 6 && !['SUCCESS', 'SUCCESSFUL', 'COMPLETED', 'TRANSACTION', 'REFERENCE', 'PAYMENT'].includes(result) ? result : null;
}

export function inspectReceipt({ text, confidence }, expectedTotal) {
  text = String(text || '').slice(0, 20_000).normalize('NFKC').replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x0966));
  const amounts = new Set();
  const amountLines = text.split(/\r?\n/).filter(line => /^\s*(?:total(?:\s+amount)?|amount(?:\s+paid|\s+transferred)?|paid\s+amount|payment\s+amount)\b/i.test(line));
  const currency = '(?:NPR|NRs\\.?|Rs\\.?|रु\\.?)';
  const amountPattern = new RegExp(amountLines.length
    ? '^(?:\\s*(?:total(?:\\s+amount)?|amount(?:\\s+paid|\\s+transferred)?|paid\\s+amount|payment\\s+amount))\\s*[:=]?\\s*(?:' + currency + ')?\\s*([-+]?\\d[\\d,]*(?:\\.\\d+)?)'
    : currency + '\\s*[:=]?\\s*([-+]?\\d[\\d,]*(?:\\.\\d+)?)', 'gim');
  for (const match of (amountLines.length ? amountLines.join('\n') : text).matchAll(amountPattern)) amounts.add(rupeesToPaisa(match[1]));
  const references = new Set();
  const referencePattern = /\b(?:transaction\s*(?:id|ref(?:erence)?(?:\s*(?:id|no\.?|number))?)|txn\s*(?:id|ref)|reference(?:\s*(?:id|no\.?|number))?|ref)\b\s*[:#=-]?\s*([a-z0-9][a-z0-9-]{5,79})[ \t]*$/gim;
  for (const match of text.matchAll(referencePattern)) {
    const reference = normalizeReceiptReference(match[1]);
    if (reference) references.add(reference);
  }
  const amount = amounts.size === 1 ? [...amounts][0] : null;
  const transactionReference = references.size === 1 ? [...references][0] : null;
  const confirmed = /\b(?:success(?:ful(?:ly)?)?|completed|paid)\b/i.test(text) &&
    !/\b(?:fail(?:ed|ure)?|unsuccessful|cancelled|canceled|pending|reversed|refunded|unpaid|not\s+(?:paid|successful|completed))\b/i.test(text);
  const summary = { amount, transactionReference, confidence: Number.isFinite(confidence) ? Math.round(confidence) : 0, confirmed };
  if (!confirmed) return { ...summary, error: 'A clear successful payment confirmation was not found.' };
  if (summary.confidence < 60) return { ...summary, error: 'The screenshot is unclear. Upload a clearer image or ask staff to review it.' };
  if (amount !== expectedTotal) return { ...summary, error: 'The receipt amount must match this order total exactly.' };
  if (!transactionReference) return { ...summary, error: 'A clear transaction/reference ID was not found. Upload a clearer screenshot or ask staff to review it.' };
  return summary;
}

export const paymentReceiptPath = (config, id) => join(config.paymentReceipts, id + '.png');

function pendingPayment(db, paymentId) {
  const payment = db.prepare(`SELECT p.*, o.print_status, o.payment_status, o.total, d.deleted_at
    FROM payments p JOIN orders o ON o.id = p.order_id JOIN documents d ON d.id = o.document_id WHERE p.id = ?`).get(paymentId);
  if (!payment || payment.status !== 'PENDING' || payment.payment_status !== 'PENDING' || payment.print_status !== 'PENDING_PAYMENT') {
    throw new ReceiptError(409, 'This payment is no longer pending. Refresh its status.');
  }
  if (Date.now() >= payment.created_at + paymentLifetime || payment.deleted_at !== null) throw new ReceiptError(409, 'This payment has expired. Start a new order.');
  if (payment.amount !== payment.total) throw new ReceiptError(409, 'The stored payment amount does not match the order. Ask staff for help.');
  return payment;
}

export function approveReceipt(db, paymentId, receiptId, summary, actor) {
  if (typeof receiptId !== 'string' || !/^[a-f0-9-]{36}$/.test(receiptId)) throw new ReceiptError(400, 'Choose an uploaded receipt to review.');
  return transact(db, () => {
    const current = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    const receipt = db.prepare('SELECT * FROM payment_receipts WHERE id = ? AND payment_id = ? AND deleted_at IS NULL').get(receiptId, paymentId);
    if (!receipt) throw new ReceiptError(404, 'Receipt unavailable.');
    if (current?.status === 'TEST_PAID' && receipt.status === 'VERIFIED') return 'TEST_PAID';
    const payment = pendingPayment(db, paymentId);
    const transactionReference = normalizeReceiptReference(summary.transactionReference);
    if (summary.amount !== payment.total || !transactionReference) throw new ReceiptError(400, 'Confirm the exact order amount and a valid transaction/reference ID.');
    const referenceHash = hash(transactionReference);
    if (db.prepare('SELECT id FROM payments WHERE receipt_reference_hash = ? OR receipt_image_hash = ?').get(referenceHash, receipt.image_hash)) {
      throw new ReceiptError(409, 'This receipt or transaction ID has already been used for another payment.');
    }
    db.prepare('UPDATE payments SET receipt_reference_hash = ?, receipt_image_hash = ? WHERE id = ?')
      .run(referenceHash, receipt.image_hash, paymentId);
    db.prepare("UPDATE payment_receipts SET status = 'VERIFIED', summary = ? WHERE id = ?")
      .run(JSON.stringify({ ...summary, transactionReference, error: undefined }), receiptId);
    return releaseTestPayment(db, payment, 'receipt:' + receiptId, actor,
      actor.startsWith('admin:') ? 'PAYMENT_RECEIPT_APPROVED' : 'PAYMENT_RECEIPT_VERIFIED',
      { receiptId, referenceHash, confidence: summary.confidence ?? null, method: actor.startsWith('admin:') ? 'admin' : 'ocr' });
  });
}

export async function verifyReceipt(db, config, payment, file, recognize) {
  let receiptId;
  let summary = {};
  try {
    pendingPayment(db, payment.id);
    const count = db.prepare('SELECT count(*) AS count FROM payment_receipts WHERE payment_id = ? AND deleted_at IS NULL').get(payment.id).count;
    if (count >= 5) throw new ReceiptError(429, 'Five receipts have been uploaded. Ask staff to review an existing upload.');
    if (!file?.buffer?.length || !['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) throw new ReceiptError(400, 'Upload a PNG, JPG or WEBP receipt image.');
    let pixels;
    try {
      const image = sharp(file.buffer, { limitInputPixels: 12_000_000, failOn: 'warning' });
      const metadata = await image.metadata();
      if (!['png', 'jpeg', 'webp'].includes(metadata.format) || metadata.pages > 1 || metadata.width < 100 || metadata.height < 100) throw new Error('Invalid receipt image.');
      pixels = await image.rotate().flatten({ background: '#fff' }).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
    } catch { throw new ReceiptError(400, 'Use a readable PNG, JPG or WEBP screenshot up to 12 megapixels.'); }
    const imageHash = hash(Buffer.concat([Buffer.from(`${pixels.info.width}:${pixels.info.height}:`), pixels.data]));
    if (db.prepare('SELECT id FROM payments WHERE receipt_image_hash = ?').get(imageHash)) throw new ReceiptError(409, 'This receipt image has already been used for another payment.');
    const png = await sharp(pixels.data, { raw: pixels.info }).png().toBuffer();
    const imageId = randomUUID();
    try {
      await writeFile(paymentReceiptPath(config, imageId), png, { mode: 0o600, flag: 'wx' });
      db.prepare("INSERT INTO payment_receipts(id,payment_id,image_hash,status,created_at) VALUES (?,?,?,'REVIEW',?)")
        .run(imageId, payment.id, imageHash, Date.now());
      receiptId = imageId;
    } catch (problem) {
      if (problem.code !== 'EEXIST') await unlink(paymentReceiptPath(config, imageId)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      throw problem;
    }
    let result;
    try { result = await recognize(png); }
    catch { throw new ReceiptError(422, 'OCR could not read this receipt. Retry with a clearer screenshot or ask staff to review the uploaded image.'); }
    summary = inspectReceipt(result, payment.amount);
    db.prepare('UPDATE payment_receipts SET summary = ? WHERE id = ?').run(JSON.stringify(summary), receiptId);
    if (summary.error) throw new ReceiptError(422, summary.error);
    const status = approveReceipt(db, payment.id, receiptId, summary, 'receipt-ocr');
    return { paymentStatus: status, receiptId };
  } catch (problem) {
    const error = problem instanceof ReceiptError ? problem : new ReceiptError(422, 'The receipt could not be verified. Retry or ask staff to review it.');
    error.receiptId = receiptId;
    transact(db, () => {
      if (receiptId) db.prepare("UPDATE payment_receipts SET summary = ? WHERE id = ? AND status = 'REVIEW'")
        .run(JSON.stringify({ ...summary, error: error.message }), receiptId);
      audit(db, 'receipt-ocr', 'PAYMENT_RECEIPT_REJECTED', payment.order_id,
        { receiptId, amount: summary.amount ?? null, confidence: summary.confidence ?? null, reason: error.message });
    });
    throw error;
  }
}

export function receiptList(db, orderId) {
  return db.prepare(`SELECT r.* FROM payment_receipts r JOIN payments p ON p.id = r.payment_id WHERE p.order_id = ? ORDER BY r.created_at DESC, r.rowid DESC`)
    .all(orderId).map(row => ({ id: row.id, status: row.status, createdAt: new Date(row.created_at).toISOString(),
      summary: JSON.parse(row.summary), imageUrl: row.deleted_at ? null : `/api/admin/orders/${orderId}/payment-receipts/${row.id}` }));
}

export async function maintainReceiptStorage(db, config) {
  const now = Date.now();
  const cutoff = now - settings(db).retentionHours * 3_600_000;
  const expired = db.prepare(`SELECT r.id FROM payment_receipts r JOIN payments p ON p.id = r.payment_id JOIN orders o ON o.id = p.order_id
    WHERE r.deleted_at IS NULL AND r.created_at <= ? AND o.updated_at <= ?
      AND o.print_status NOT IN ('PENDING_PAYMENT','QUEUED','PROCESSING','SUBMITTED_TO_PRINTER','RETRY_PENDING') LIMIT 500`).all(cutoff, cutoff);
  for (const { id } of expired) {
    await unlink(paymentReceiptPath(config, id)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    db.prepare("UPDATE payment_receipts SET deleted_at = ?, summary = '{}' WHERE id = ?").run(now, id);
  }
  for (const entry of await readdir(config.paymentReceipts, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[a-f0-9-]{36}\.png$/.test(entry.name)) continue;
    const path = join(config.paymentReceipts, entry.name);
    const info = await stat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (info && !db.prepare('SELECT id FROM payment_receipts WHERE id = ?').get(entry.name.slice(0, -4)) && info.mtimeMs < now - 3_600_000) {
      await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
}
