import { CheckCircle2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import './payment-receipt.css';

const animationUrl = 'https://lottie.host/embed/81889a50-8992-46bc-b655-ac0d8756f75c/0vCZXfp96u.lottie';
const confirmationKey = id => 'kiosk-payment-confirmed:' + id;
export function acknowledgePayment(id) {
  try {
    sessionStorage.setItem(confirmationKey(id), '1');
    const review = JSON.parse(sessionStorage.getItem('kiosk-reviewed-order'));
    const checkout = JSON.parse(sessionStorage.getItem('kiosk-checkout-session'));
    if (review?.orderId === id && checkout?.sessionId === review.sessionId) sessionStorage.removeItem('kiosk-checkout-session');
  } catch { /* Confirmation still works without storage. */ }
}

export function usePaymentConfirmation(id, paid, onComplete) {
  const complete = useRef(onComplete);
  complete.current = onComplete;
  const [dismissed, setDismissed] = useState(null);
  let seen = false;
  try { seen = sessionStorage.getItem(confirmationKey(id)) === '1'; } catch { /* Use in-memory state. */ }
  const show = Boolean(id && paid && dismissed !== id && !seen);
  useEffect(() => {
    if (!show) return;
    const timer = setTimeout(() => {
      acknowledgePayment(id);
      setDismissed(id);
      complete.current?.();
    }, 3500);
    return () => clearTimeout(timer);
  }, [id, show]);
  return show;
}

export function PaymentAnimation({ online = true, compact = false }) {
  const [available, setAvailable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setAvailable(false);
    setLoaded(false);
    if (!online || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    // Probe reachability so a disconnected LAN shows the local SVG instead of a broken iframe.
    fetch(animationUrl, { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal })
      .then(() => { if (!controller.signal.aborted) setAvailable(true); })
      .catch(() => {})
      .finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [online]);
  return <div className={'payment-success-art' + (compact ? ' payment-success-art-compact' : '')} data-loaded={loaded && available}>
    <CheckCircle2 className="payment-success-check" aria-label="Payment confirmed" />
    {available && <iframe className="payment-success-animation" src={animationUrl} title="Payment confirmation animation"
      sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" allow="autoplay"
      onLoad={() => setLoaded(true)} onError={() => { setAvailable(false); setLoaded(false); }} />}
  </div>;
}

export function PaymentSuccess({ online, children }) {
  return <section className="card payment-card payment-success" role="status" aria-live="polite">
    <PaymentAnimation online={online} />
    <h1>Test payment accepted</h1>
    <p className="muted">Payment confirmed. Your print job is queued.</p>
    {children}
  </section>;
}
