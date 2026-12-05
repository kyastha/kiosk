import {
  Check, CircleX, ClipboardCheck, Files, Maximize, Minimize,
  Link2, Printer, QrCode, Settings2, Smartphone,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, money, statusLabels, TEST_LABEL } from './api.js';
import { useLiveSnapshot } from './live.js';
import { PrinterArtwork } from './print-artwork.jsx';
import { PaymentAnimation } from './payment-success.jsx';
import './kiosk.css';

const confirmationMs = 3000;
const displayStates = {
  idle: ['Ready to scan', 'Start a print order from your phone.', QrCode],
  SCANNED: ['Phone connected', 'Enter your name and choose files on your phone.', Smartphone],
  SELECTING: ['Choosing files', 'Add the documents you want to print.', Files],
  UPLOADING: ['Preparing your files', 'The kiosk is preparing PDF previews.', Files],
  SETTINGS: ['Choosing print settings', 'Check the preview, pages and number of copies on your phone.', Settings2],
  REVIEW: ['Reviewing the order', 'Confirm the selected pages and exact total on your phone.', ClipboardCheck],
  pending: ['Checkout in progress', 'Tap Continue to pay on your phone, then point the live camera scanner at this QR.', Smartphone],
  paid: ['Test payment accepted', 'Your job is in the print queue. Track it on your phone.', Check],
  failed: ['Test payment ended', 'Scan again to start a new print order.', CircleX],
};
const steps = [
  ['Scan', 'Scan the permanent access QR with your phone camera to begin.'],
  ['Files', 'Enter your name and select up to eight files on your phone.'],
  ['Settings', 'Preview each file and choose pages, copies, orientation and scaling.'],
  ['Review', 'Check every file and the total price before continuing.'],
  ['Test payment', 'Continue to pay opens the live camera scanner. Point it at the payment QR, then enter the demo PIN on your phone.'],
  ['Printing', 'Follow the print queue and collect your pages when the printer reports completion.'],
];
const journeyStages = { SCANNED: 0, SELECTING: 1, UPLOADING: 1, SETTINGS: 2, REVIEW: 3, pending: 4, paid: 5, failed: 4 };

function useDisplayPhase(activity, order) {
  const [dismissed, setDismissed] = useState(null);
  const id = activity?.sessionId || order?.id;
  const payment = order?.paymentStatus;
  const terminal = payment === 'TEST_PAID' || payment === 'FAILED';
  const updatedAt = order?.paymentUpdatedAt ?? order?.updatedAt;
  useEffect(() => {
    if (!id || !terminal || dismissed === id) return;
    const elapsed = Date.now() - Date.parse(updatedAt);
    const delay = Number.isFinite(elapsed) ? Math.max(0, confirmationMs - elapsed) : confirmationMs;
    const timer = setTimeout(() => setDismissed(id), Math.min(delay, confirmationMs));
    return () => clearTimeout(timer);
  }, [id, terminal, updatedAt, dismissed]);

  if (!id || dismissed === id) return 'idle';
  if (terminal) {
    if (Date.now() - Date.parse(updatedAt) >= confirmationMs) return 'idle';
    return payment === 'TEST_PAID' ? 'paid' : 'failed';
  }
  if (payment === 'PENDING') return 'pending';
  return displayStates[activity?.stage] ? activity.stage : 'idle';
}

function Workflow({ phase, activity }) {
  const current = journeyStages[phase] ?? 0;
  const [selection, setSelection] = useState(null);
  const selected = selection ?? current;
  const [, detail] = steps[selected];
  const count = activity?.fileCount;
  const track = useRef(null);

  useEffect(() => {
    const container = track.current;
    const active = container.querySelector('[aria-current="step"]');
    container.scrollLeft += active.getBoundingClientRect().left - container.getBoundingClientRect().left
      - (container.clientWidth - active.offsetWidth) / 2;
  }, [current]);

  return (
    <section className="kiosk-workflow" aria-labelledby="workflow-title">
      <div className="kiosk-workflow-heading">
        <h2 id="workflow-title">Print workflow</h2>
        <span>Step {current + 1} of {steps.length}</span>
      </div>
      <div className="kiosk-workflow-track" ref={track}>
        <ol className="kiosk-workflow-steps" aria-label="Print workflow">
          {steps.map(([name], index) => (
            <li key={name} data-state={index === current ? 'active' : index < current ? 'complete' : 'upcoming'}>
              <button
                type="button"
                aria-label={name}
                aria-describedby={`workflow-step-status-${index}`}
                aria-current={index === current ? 'step' : undefined}
                aria-pressed={selected === index}
                aria-controls="workflow-detail"
                onClick={() => setSelection(index)}
              >
                <span className="kiosk-workflow-number" aria-hidden="true">
                  {index < current ? <Check size={18} strokeWidth={3} /> : index + 1}
                </span>
                <span className="kiosk-workflow-label">{name}</span>
                <span className="kiosk-workflow-state" id={`workflow-step-status-${index}`}>
                  {index < current ? 'Completed' : index === current ? 'In progress' : 'Upcoming'}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div id="workflow-detail" className="kiosk-workflow-detail" role="region" aria-label="Step details">
        <p>{detail}</p>
        {selected === 1 && count > 0 && phase !== 'idle' && (
          <small>{count} {count === 1 ? 'file selected' : 'files selected'}</small>
        )}
      </div>
    </section>
  );
}

function PaymentQr({ order }) {
  const [error, setError] = useState(false);
  return (
    <section className="kiosk-qr-card kiosk-payment-card" aria-label="Order test payment QR">
      <div className="kiosk-qr-tag"><QrCode size={15} aria-hidden="true" /> Payment for this order</div>
      <strong className="kiosk-payment-total">{money(order.total)}</strong>
      <div className="kiosk-qr-frame">
        <span aria-hidden="true" />
        <img
          key={order.paymentQrUrl}
          src={order.paymentQrUrl}
          width="280"
          height="280"
          alt="Scan this QR code for the current test payment"
          onLoad={() => setError(false)}
          onError={() => setError(true)}
        />
      </div>
      <p>{error ? 'The payment QR could not load. Refresh the kiosk screen.' : 'Scan this QR with your phone’s live camera'}</p>
      <div className="kiosk-qr-tear" aria-hidden="true" />
      <small className="kiosk-test-payment-label">{TEST_LABEL}</small>
    </section>
  );
}

function PrintingStatus({ order, connected }) {
  if (!order) return null;
  return (
    <section className="kiosk-printing-status" aria-label="Latest print job" aria-live="polite">
      <span className="kiosk-status-icon"><Printer size={20} aria-hidden="true" /></span>
      <div>
        <strong>{statusLabels[order.printStatus] || 'Waiting for print status'}</strong>
        <p>{order.printStatus === 'COMPLETED' ? 'Collect your printed pages at the kiosk.' : 'Latest paid print job'}</p>
      </div>
      {!connected && <small>Reconnecting for updates</small>}
    </section>
  );
}

export default function Kiosk({ online }) {
  const { connected, value } = useLiveSnapshot('/ws/kiosk', online);
  const [config, setConfig] = useState(null);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [fullscreenError, setFullscreenError] = useState(false);
  const [qrError, setQrError] = useState(false);
  const display = useRef(null);
  const activity = value?.activity;
  const order = value?.order;
  const phase = useDisplayPhase(activity, order);
  const [title, description, Icon] = displayStates[phase];
  const pendingPayment = phase === 'pending' && order?.paymentQrUrl && Number.isSafeInteger(order.total);
  const journeyKey = activity?.sessionId || order?.id || 'idle';

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    api('/api/config', { signal: controller.signal }).then(setConfig).catch(() => {});
    return () => controller.abort();
  }, [online, connected]);

  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (display.current.requestFullscreen) await display.current.requestFullscreen();
      else throw new Error('Fullscreen API unavailable');
      setFullscreenError(false);
    } catch {
      setFullscreenError(true);
    }
  }

  return (
    <main className="kiosk-display" id="main" ref={display} data-phase={phase} data-printing={Boolean(value?.printingOrder)}>
      <div className="kiosk-content">
        <section className="kiosk-copy">
          <p className="kiosk-eyebrow">SCHOOL PRINTING</p>
          <h1>Print from<br /> your phone.</h1>
          <p className="kiosk-lede">Scan the QR code, then use your phone to prepare your print.</p>
          <div className="kiosk-artwork-wrap"><PrinterArtwork phone compact className="kiosk-artwork" /></div>
          <div className="kiosk-status" data-phase={phase} aria-live="polite">
            <div className="kiosk-status-inner" key={phase}>
              <span className="kiosk-status-icon">{phase === 'paid' ? <PaymentAnimation compact online={online} /> : <Icon size={21} aria-hidden="true" />}</span>
              <div><h2>{title}</h2><p>{description}</p></div>
              {(phase === 'idle' || phase === 'paid') && <span className="kiosk-status-check"><Check size={22} aria-hidden="true" /></span>}
            </div>
          </div>
          <Workflow
            key={journeyKey + ':' + phase}
            phase={phase}
            activity={activity}
          />
          <PrintingStatus order={value?.printingOrder} connected={connected} />
        </section>
        <div className="kiosk-qr-grid" data-payment={Boolean(pendingPayment)}>
          {!pendingPayment && <section className="kiosk-qr-card" aria-label="Permanent kiosk access QR">
            <div className="kiosk-qr-tag"><Smartphone size={20} aria-hidden="true" /> Scan here · Access QR</div>
            <div className="kiosk-qr-frame">
              <span aria-hidden="true" />
              <img
                src="/api/kiosk/qr"
                width="320"
                height="320"
                alt="Scan this QR code to start printing"
                onError={() => setQrError(true)}
                onLoad={() => setQrError(false)}
              />
            </div>
            {qrError ? <p role="status">The QR could not load. Refresh to try again.</p> : <p>Open your phone camera to begin</p>}
            <div className="kiosk-qr-tear" aria-hidden="true" />
            {config?.onboardingUrl && <small className="kiosk-url-pill"><Link2 size={20} aria-hidden="true" />{new URL(config.onboardingUrl).host}</small>}
          </section>}
          {pendingPayment && <PaymentQr key={order.id} order={order} />}
        </div>
      </div>
      <footer className="kiosk-foot">
        <span className="kiosk-connection" data-connected={connected}>
          <span aria-hidden="true" />{connected ? 'Live updates' : online ? 'Connecting to live updates' : 'Offline'}
        </span>
        <div className="kiosk-controls">
          {fullscreenError && <span className="kiosk-fullscreen-error" role="status">Use your browser’s fullscreen command.</span>}
          <span>{TEST_LABEL}</span>
          <button type="button" className="kiosk-fullscreen" onClick={toggleFullscreen}>
            {fullscreen ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
            {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          </button>
        </div>
      </footer>
    </main>
  );
}
