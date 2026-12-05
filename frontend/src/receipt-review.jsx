import { useState } from 'react';
import { dateTime, money } from './api.js';
import { adminApi as api } from './admin-api.js';
import { ErrorMessage } from './ui.jsx';
import './payment-receipt.css';

export default function ReceiptReview({ order, online, onApproved }) {
  const [selected, setSelected] = useState('');
  const [reference, setReference] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const receipt = order.paymentReceipts?.find(item => item.id === selected);
  if (!order.paymentReceipts?.length) return null;
  async function approve(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api('/api/admin/orders/' + encodeURIComponent(order.id) + '/approve-receipt', {
        method: 'POST', body: { receiptId: receipt.id, transactionReference: reference, amount: order.total, confirmed },
      });
      setSelected(''); onApproved();
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <section className="receipt-admin-review" aria-label="Payment receipt review">
    <h3>Payment receipts</h3>
    <ul className="record-list">{order.paymentReceipts.map(item => <li key={item.id}>
      <div><span>{dateTime(item.createdAt)} · {item.status === 'VERIFIED' ? 'Verified' : 'Needs review'}</span>
        {item.imageUrl ? <button className="text-button" type="button" onClick={() => { setSelected(item.id); setReference(item.summary.transactionReference || ''); setConfirmed(false); setError(''); }}>Inspect receipt</button> : <span>Removed by retention</span>}
      </div>
      {item.summary.error && <small>{item.summary.error}</small>}
    </li>)}</ul>
    {receipt?.imageUrl && <div className="receipt-inspection">
      <a href={receipt.imageUrl} target="_blank" rel="noreferrer">Open full receipt</a>
      <img src={receipt.imageUrl} alt="Uploaded payment receipt for administrator review" />
      <p>Required amount: <strong>{money(order.total)}</strong></p>
      {order.paymentStatus === 'PENDING' && <form onSubmit={approve}>
        <label className="field"><span>Receipt transaction/reference ID</span><input required minLength={6} maxLength={80} value={reference} onChange={event => setReference(event.target.value)} /></label>
        <label className="receipt-confirm"><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I inspected the successful receipt and confirmed its amount matches {money(order.total)}.</label>
        <button className="button primary" disabled={!confirmed || busy || !online}>{busy ? 'Approving…' : 'Approve receipt and queue print'}</button>
      </form>}
      <ErrorMessage message={error} />
    </div>}
  </section>;
}
