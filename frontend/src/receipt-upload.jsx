import { Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { ErrorMessage, Loading } from './ui.jsx';
import './payment-receipt.css';

export default function ReceiptUpload({ reference, accessKey, online, disabled, onVerified, onBusy }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (!online) request.current?.abort(); }, [online]);

  async function upload(event) {
    event.preventDefault();
    if (!file || busy || disabled || !online || !reference) return;
    setError(''); setReview(false);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 ** 2) {
      setError('Choose a PNG, JPG or WEBP screenshot up to 5 MB.'); return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); onBusy?.(true);
    const body = new FormData();
    body.set('receipt', file);
    try {
      const result = await api('/api/payments/' + encodeURIComponent(reference) + '/verify-receipt', {
        method: 'POST', body, signal: controller.signal, headers: accessKey ? { 'X-Order-Key': accessKey } : {},
      });
      if (!controller.signal.aborted) onVerified(result);
    } catch (problem) {
      if (problem.name === 'AbortError') setError('Upload interrupted. Reconnect and refresh payment status before retrying.');
      else { setError(problem.message); setReview(Boolean(problem.receiptId)); }
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); onBusy?.(false); }
    }
  }

  return <form className="receipt-upload" onSubmit={upload}>
    <div><h2>Upload Payment Receipt</h2><p className="muted">Already have a receipt? Upload a clear screenshot showing the amount, successful status and transaction ID.</p></div>
    <label className="field"><span>Payment receipt image</span><input type="file" accept="image/png,image/jpeg,image/webp"
      disabled={busy || disabled || !online} required onChange={event => { setFile(event.target.files?.[0] || null); setError(''); }} /></label>
    <button className="button secondary full" disabled={!file || busy || disabled || !online || !reference}>
      <Upload size={18} aria-hidden="true" /> {busy ? 'Reading receipt…' : 'Upload Payment Receipt'}
    </button>
    {busy && <Loading>Verifying the receipt on the kiosk…</Loading>}
    <ErrorMessage message={error} />
    {review && <p className="receipt-review-note" role="status">Your receipt is saved privately. You can retry with a clearer image or ask staff to review it in the admin dashboard.</p>}
  </form>;
}
