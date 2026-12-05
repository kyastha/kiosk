import {
  Activity,
  ArrowLeft,
  BarChart3,
  CalendarDays,
  ClipboardList,
  CreditCard,
  Download,
  Gauge,
  ListOrdered,
  LogOut,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  ExternalLink,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api as sessionApi, dateTime, money, orderInfo, statusLabels, TEST_LABEL } from './api.js';
import { adminApi as api, SESSION_EXPIRED } from './admin-api.js';
import { Details, ErrorMessage, Header, Loading, Status } from './ui.jsx';
import ReceiptReview from './receipt-review.jsx';
import './admin.css';

const tabs = [
  ['overview', 'Overview', Gauge],
  ['orders', 'Orders', ClipboardList],
  ['payments', 'Payments', CreditCard],
  ['jobs', 'Print jobs', ListOrdered],
  ['printer', 'Printer', Printer],
  ['settings', 'Settings', Settings2],
  ['reports', 'Reports', BarChart3],
  ['access', 'Kiosk access', QrCode],
];
const jobFilters = [
  'PENDING_PAYMENT',
  'PAYMENT_FAILED',
  'QUEUED',
  'PROCESSING',
  'SUBMITTED_TO_PRINTER',
  'RETRY_PENDING',
  'FAILED',
  'COMPLETED',
  'COMPLETION_UNCONFIRMED',
  'CANCELLED',
];
const paymentFilters = ['TEST_PAID', 'FAILED', 'PENDING'];
const pageSize = 25;

function useAdminQuery(path, online, interval = 0) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!online || !path) return;
    const controller = new AbortController();
    let timer;
    setResult(current => current?.path === path
      ? { ...current, pending: true, error: '' }
      : { path, pending: true });
    async function load() {
      try {
        const data = await api(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResult({ path, data, updatedAt: new Date().toISOString(), pending: false });
      } catch (problem) {
        if (controller.signal.aborted || problem.name === 'AbortError') return;
        setResult(current => ({ ...current, path, error: problem.message, pending: false }));
        if (problem.status === 401) return;
      }
      if (interval && !controller.signal.aborted) timer = setTimeout(load, interval);
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, online, interval, revision]);

  const current = result?.path === path ? result : null;
  return {
    data: current?.data,
    error: current?.error,
    pending: online && !!path && (!current || current.pending),
    updatedAt: current?.updatedAt,
    refresh: () => setRevision((value) => value + 1),
  };
}

function AdminPageTitle({ title, text, children }) {
  return (
    <div className="admin-title">
      <div>
        <p className="eyebrow">KIOSK ADMIN</p>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      {children}
    </div>
  );
}

function AdminState({ query }) {
  return (
    <>
      <ErrorMessage message={query.error}>
        <button className="text-button" type="button" onClick={query.refresh}>
          Try again
        </button>
      </ErrorMessage>
      {query.pending && !query.data && <Loading>Loading admin data…</Loading>}
    </>
  );
}

function StatGrid({ values }) {
  return (
    <div className="stats-grid">
      {values.map(([label, value, Icon]) => (
        <div className="card stat-card" key={label}>
          <span>{Icon && <Icon size={16} aria-hidden="true" />}{label}</span>
          <strong>{value ?? '—'}</strong>
        </div>
      ))}
    </div>
  );
}

function LiveRefresh({ query, online }) {
  return <div className="admin-live-refresh">
    <span>{!online ? 'Offline · updates paused' : query.error ? 'Updates interrupted' : query.updatedAt ? 'Updated ' + dateTime(query.updatedAt) : 'Connecting…'}</span>
    <button className="button secondary" type="button" disabled={!online || query.pending} onClick={query.refresh}>
      <RefreshCw size={15} aria-hidden="true" /> Refresh
    </button>
  </div>;
}

function Overview({ online, navigate }) {
  const query = useAdminQuery('/api/admin/overview', online, 5000);
  const stats = query.data;
  return (
    <>
      <AdminPageTitle title="Overview" text="Monitor orders, payments and the print queue.">
        <LiveRefresh query={query} online={online} />
      </AdminPageTitle>
      <div className="notice notice-warning">
        <strong>{TEST_LABEL}</strong>
      </div>
      <AdminState query={query} />
      {stats && (
        <>
          <StatGrid
            values={[
              ['Total orders', stats.totalOrders, ClipboardList],
              ['Successful test payments', stats.testPaid, CreditCard],
              ['Failed test payments', stats.failedPayments, Activity],
              ['Test transaction total', money(stats.testAmount), BarChart3],
            ]}
          />
          <div className="admin-section-heading">
            <div><h2>Print queue</h2><p className="muted">Queue and printer status update every 5 seconds.</p></div>
            <button className="text-button" type="button" onClick={() => navigate('jobs')}>View print jobs <ListOrdered size={16} /></button>
          </div>
          <StatGrid
            values={[
              ['Pending print jobs', stats.pendingJobs],
              ['Completed print jobs', stats.completedJobs],
              ['Output unconfirmed', stats.unconfirmedJobs],
              ['Failed print jobs', stats.failedJobs],
            ]}
          />
          <section className="card panel">
            <div className="section-heading">
              <span className="feature-icon">
                <Activity size={22} />
              </span>
              <div>
                <h2>Printer status</h2>
                <p>Last reported by the kiosk print agent.</p>
              </div>
            </div>
            <PrinterSummary printer={stats.printer} />
            <button className="text-button" type="button" onClick={() => navigate('printer')}>Manage printer <Printer size={16} /></button>
          </section>
        </>
      )}
    </>
  );
}

function PrinterSummary({ printer }) {
  if (!printer) return <p className="muted">Waiting for the kiosk print agent.</p>;
  const reasons = Array.isArray(printer.reasons) ? printer.reasons.join(', ') : printer.reasons;
  return (
    <Details
      rows={[
        ['CUPS queue', printer.queue || 'Unconfigured'],
        ['Status', <Status value={printer.status} />],
        ['Availability and errors', reasons || 'No errors reported'],
        ['Agent last seen', dateTime(printer.lastSeen)],
        [
          'Active CUPS jobs',
          Array.isArray(printer.activeJobs) ? printer.activeJobs.length : printer.activeJobs,
        ],
      ]}
    />
  );
}

function DateFilters({ from, to, update }) {
  return (
    <>
      <label className="field">
        <span>From date</span>
        <input type="date" value={from} max={to || undefined} onChange={(event) => update('from', event.target.value)} />
      </label>
      <label className="field">
        <span>To date</span>
        <input
          type="date"
          value={to}
          min={from || undefined}
          onChange={(event) => update('to', event.target.value)}
        />
      </label>
    </>
  );
}

function OrderTable({ orders, onOrder, mode }) {
  if (!orders.length) return <p className="empty">No matching orders.</p>;
  return (
    <div className="table-scroll" tabIndex={0} aria-label="Order results">
      <table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th>Created (Nepal)</th>
            <th>Test payment</th>
            <th>Printing</th>
            <th>Amount</th>
            {mode === 'payments' && <th>Payment reference</th>}
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id}>
              <td>
                <button type="button" className="text-button order-link" onClick={() => onOrder(order.id)}>
                  {order.id}
                </button>
              </td>
              <td>{order.customerName}</td>
              <td>{dateTime(order.createdAt)}</td>
              <td>
                <Status value={order.paymentStatus} label={statusLabels[order.paymentStatus]} />
              </td>
              <td>
                <Status value={order.printStatus} label={statusLabels[order.printStatus]} />
              </td>
              <td>{money(order.total)}</td>
              {mode === 'payments' && <td className="reference-cell">{order.paymentReference || '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function readable(value) {
  return String(value || '').replaceAll('_', ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase());
}

function RecordHistory({ order }) {
  return (
    <>
      <h3>Print attempts</h3>
      {order.attempts?.length ? (
        <ul className="record-list">
          {order.attempts.map((attempt, index) => (
            <li key={attempt.id || index}>
              <div>
                <strong>Attempt {attempt.attemptNumber ?? index + 1}</strong>
                <Status value={attempt.status} label={statusLabels[attempt.status]} />
              </div>
              <small>
                {dateTime(attempt.createdAt || attempt.startedAt)}
                {attempt.cupsId ? ' · CUPS ' + attempt.cupsId : ''}
              </small>
              {attempt.queue && <small>Queue: {attempt.queue}</small>}
              {attempt.updatedAt && <small>Last updated: {dateTime(attempt.updatedAt)}</small>}
              {attempt.error && <p>{attempt.error}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No attempts recorded.</p>
      )}
      <h3>Audit logs</h3>
      <p className="muted">Latest activity first, up to 100 events.</p>
      {order.events?.length ? (
        <ol className="record-list admin-timeline">
          {order.events.map((event, index) => (
            <li key={event.id || index}>
              <strong>{readable(event.action || event.type)}</strong>
              <small>{dateTime(event.createdAt || event.timestamp)}</small>
              {event.actor && <small>By {event.actor}</small>}
              {event.detail && Object.keys(event.detail).length > 0 && (
                <details className="admin-event-detail">
                  <summary>Event details</summary>
                  <pre>{JSON.stringify(event.detail, null, 2)}</pre>
                </details>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No activity recorded.</p>
      )}
    </>
  );
}

function OrderModal({ close, busy, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    element.showModal();
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);
  return createPortal(
    <dialog ref={dialog} className="admin-modal" aria-labelledby="admin-order-title" aria-describedby="admin-order-id"
      onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const elements = [...event.currentTarget.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])')]
          .filter(element => element.getClientRects().length > 0);
        const first = elements[0];
        const last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}
      onCancel={event => { event.preventDefault(); if (!busy) close(); }}
      onClick={event => {
        if (event.target !== event.currentTarget || busy) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      }}>
      <div className="admin-modal-heading">
        <div><p className="eyebrow">ORDER RECORD</p><h2 id="admin-order-title">Order details</h2></div>
        <button className="button secondary" type="button" aria-label="Close order details" autoFocus onClick={close} disabled={busy}><X size={18} /></button>
      </div>
      {children}
    </dialog>, document.body,
  );
}

function OrderDetail({ id, online, close, changed }) {
  const query = useAdminQuery('/api/admin/orders/' + encodeURIComponent(id), online, 5000);
  const order = query.data?.order || query.data;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState('');
  const canRetry =
    order?.paymentStatus === 'TEST_PAID' &&
    ['FAILED', 'RETRY_PENDING'].includes(order.printStatus) &&
    order.retrySafe === true;
  const canCancel =
    order?.paymentStatus === 'TEST_PAID' && ['QUEUED', 'RETRY_PENDING'].includes(order.printStatus);

  async function act(action) {
    setBusy(action);
    setError('');
    setMessage('');
    try {
      await api('/api/admin/jobs/' + encodeURIComponent(id) + '/' + action, { method: 'POST', body: {} });
      setMessage(action === 'retry' ? 'Retry queued.' : 'Print job cancelled.');
      query.refresh();
      changed();
    } catch (problem) {
      setError(problem.message);
      query.refresh();
    } finally {
      setBusy('');
      setConfirm('');
    }
  }

  return (
    <OrderModal close={close} busy={!!busy}>
      <p id="admin-order-id" className="muted break-word admin-order-id">{id}</p>
      <AdminState query={query} />
      {order && (
        <>
          <div className="admin-detail-columns">
          <section aria-label="Print settings snapshot">
          <h3>Print settings snapshot</h3>
          <p className="muted">Settings and prices saved when this order was created.</p>
          <Details rows={orderInfo(order)} />
          {order.items?.length > 0 && <ul className="record-list" aria-label="Order documents">
            {order.items.map((item, index) => <li key={item.documentId || index}>
              <strong>{item.fileName || 'Document ' + (index + 1)}</strong>
              <small>Pages: {item.pageRanges || 'All pages'} · {item.printablePages} selected</small>
            </li>)}
          </ul>}
          </section>
          <section aria-label="Payment and print status">
          <h3>Payment &amp; printing</h3>
          <Details
            rows={[
              ['Created', dateTime(order.createdAt)],
              ['Test payment reference', order.paymentReference],
              [
                'Payment status',
                <Status value={order.paymentStatus} label={statusLabels[order.paymentStatus]} />,
              ],
              ['Print status', <Status value={order.printStatus} label={statusLabels[order.printStatus]} />],
              ['Print error', order.printError],
              ['Test transaction amount', money(order.total)],
            ]}
          />
          </section>
          </div>
          {order.printStatus === 'FAILED' && !canRetry && (
            <p className="muted">
              This attempt requires printer reconciliation before a retry can be released.
            </p>
          )}
          {['PROCESSING', 'SUBMITTED_TO_PRINTER', 'COMPLETION_UNCONFIRMED'].includes(order.printStatus) && <p className="notice notice-warning">
            Check the printer before taking further action. A submitted or uncertain job cannot be retried here.
          </p>}
          <ReceiptReview key={order.id} order={order} online={online} onApproved={() => { query.refresh(); changed(); }} />
          <ErrorMessage message={error} />
          {message && (
            <p className="notice notice-success" role="status">
              {message}
            </p>
          )}
          {(canRetry || canCancel) && (
            <div className="inline-actions">
              {canRetry && (
                <button
                  className="button secondary"
                  type="button"
                  disabled={!!busy || !online}
                  onClick={() => setConfirm('retry')}
                >
                  Retry print job
                </button>
              )}
              {canCancel && (
                <button
                  className="button secondary"
                  type="button"
                  disabled={!!busy || !online}
                  onClick={() => setConfirm('cancel')}
                >
                  Cancel print job
                </button>
              )}
            </div>
          )}
          {confirm && (
            <div className="notice notice-warning confirmation">
              <p>
                {confirm === 'retry'
                  ? 'Queue another attempt for this order?'
                  : 'Cancel this queued print job?'}
              </p>
              <div className="inline-actions">
                <button
                  className="button primary"
                  type="button"
                  disabled={!!busy || !online || (confirm === 'retry' ? !canRetry : !canCancel)}
                  onClick={() => act(confirm)}
                >
                  {busy ? 'Working…' : 'Confirm ' + confirm}
                </button>
                <button
                  className="button secondary"
                  type="button"
                  disabled={!!busy}
                  onClick={() => setConfirm('')}
                >
                  Go back
                </button>
              </div>
            </div>
          )}
          <RecordHistory order={order} />
        </>
      )}
    </OrderModal>
  );
}

function Orders({ mode, online }) {
  const initial = {
    q: '',
    from: '',
    to: '',
    paymentStatus: mode === 'payments' ? 'TEST_PAID' : '',
    printStatus: mode === 'jobs' ? 'QUEUED' : '',
  };
  const [filters, setFilters] = useState(initial);
  const [search, setSearch] = useState(initial);
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(pageSize);
  const [id, setId] = useState('');
  const dateQuery = new URLSearchParams(Object.entries(search).filter(([, value]) => value !== ''));
  const params = new URLSearchParams(dateQuery);
  params.set('limit', limit);
  params.set('offset', page * limit);
  const query = useAdminQuery('/api/admin/orders?' + params.toString(), online, mode === 'jobs' ? 5000 : 0);
  const { orders = [], total = 0 } = query.data || {};
  useEffect(() => {
    if (query.data && page > 0 && page * limit >= total) setPage(Math.max(0, Math.ceil(total / limit) - 1));
  }, [query.data, page, limit, total]);
  const titles = {
    orders: ['Orders', 'Find orders by customer, order ID or date.'],
    payments: ['Test payments', 'Review simulated transactions and their references.'],
    jobs: ['Print jobs', 'Review the queue, previous attempts and print failures.'],
  };

  function update(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  return (
    <>
      <AdminPageTitle title={titles[mode][0]} text={titles[mode][1]}>
        {mode === 'payments' && (
          <a className="button secondary" href={'/api/admin/reports.csv?' + dateQuery.toString()} download>
            <Download size={18} /> Export CSV
          </a>
        )}
      </AdminPageTitle>
      <div className="notice notice-warning">
        <strong>{TEST_LABEL}</strong>
      </div>
        <>
          <form
            className="card panel filters"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch({ ...filters, q: filters.q.trim() });
              setPage(0);
              query.refresh();
            }}
          >
            <label className="field search-field">
              <span>Order ID or customer</span>
              <span className="input-icon">
                <Search size={17} />
                <input
                  value={filters.q}
                  onChange={(event) => update('q', event.target.value)}
                  placeholder="Search orders"
                  maxLength={100}
                />
              </span>
            </label>
            <DateFilters {...filters} update={update} />
              <label className="field">
                <span>Payment status</span>
                <select
                  value={filters.paymentStatus}
                  onChange={(event) => update('paymentStatus', event.target.value)}
                >
                  <option value="">All payments</option>
                  {paymentFilters.map((status) => (
                    <option value={status} key={status}>
                      {statusLabels[status]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Print status</span>
                <select
                  value={filters.printStatus}
                  onChange={(event) => update('printStatus', event.target.value)}
                >
                  <option value="">All statuses</option>
                  {jobFilters.map((status) => (
                    <option value={status} key={status}>
                      {statusLabels[status]}
                    </option>
                  ))}
                </select>
              </label>
            <button className="button primary" type="submit" disabled={!online || query.pending}>
              Apply filters
            </button>
            <button className="button secondary" type="button" disabled={!online} onClick={() => {
              const cleared = { q: '', from: '', to: '', paymentStatus: '', printStatus: '' };
              setFilters(cleared); setSearch(cleared); setPage(0); query.refresh();
            }}>Clear filters</button>
          </form>
          <AdminState query={query} />
          {query.data && (
            <section className="card table-card">
              <div className="admin-table-heading"><h2>{total} {total === 1 ? 'order' : 'orders'}</h2>
                <button className="text-button" type="button" onClick={query.refresh} disabled={!online || query.pending}><RefreshCw size={15} /> Refresh orders</button>
              </div>
              <OrderTable orders={orders} onOrder={setId} mode={mode} />
              <div className="pagination">
                <span>
                  {total ? page * limit + 1 : 0}–{page * limit + orders.length} of {total}
                </span>
                <div className="inline-actions">
                  <label className="admin-page-size">Rows per page <select value={limit} onChange={event => { setLimit(Number(event.target.value)); setPage(0); }}>
                    {[10, 25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
                  </select></label>
                  <button
                    className="button secondary"
                    type="button"
                    disabled={page === 0 || !online || query.pending}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </button>
                  <button
                    className="button secondary"
                    type="button"
                    disabled={(page + 1) * limit >= total || !online || query.pending}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </section>
          )}
        </>
      {id && <OrderDetail key={id} id={id} online={online} close={() => setId('')} changed={query.refresh} />}
    </>
  );
}

function PrinterForm({ printer, online, changed }) {
  const [queue, setQueue] = useState(printer?.queue || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function run(path, method, body, success) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api(path, { method, body });
      setMessage(success + (result?.jobId ? ' Job ' + result.jobId + '.' : ''));
      changed();
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card panel">
      <h2>Printer configuration</h2>
      <p className="muted">Enter the exact CUPS queue name configured on the Linux kiosk.</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run('/api/admin/printer', 'PATCH', { queue: queue.trim() }, 'Printer configuration saved.');
        }}
      >
        <label className="field">
          <span>CUPS queue name</span>
          <input value={queue} onChange={(event) => setQueue(event.target.value)} required maxLength={127}
            pattern="[a-zA-Z0-9_.\-]+" title="Use letters, numbers, underscores, dots or hyphens." disabled={!online || busy} />
        </label>
        <div className="inline-actions">
          <button className="button primary" type="submit" disabled={!online || busy || !queue.trim()}>
            Save printer
          </button>
          <button
            className="button secondary"
            type="button"
            disabled={!online || busy || !printer?.queue || queue.trim() !== printer.queue}
            onClick={() => run('/api/admin/printer/test', 'POST', {}, 'Test page queued.')}
          >
            Queue test page
          </button>
        </div>
      </form>
      {queue.trim() !== (printer?.queue || '') && <p className="muted">Save this queue before sending a test page.</p>}
      <ErrorMessage message={error} />
      {message && (
        <p className="notice notice-success" role="status">
          {message}
        </p>
      )}
    </section>
  );
}

function PrinterPage({ online }) {
  const query = useAdminQuery('/api/admin/printer', online, 5000);
  const printer = query.data;
  return (
    <>
      <AdminPageTitle title="Printer" text="Check the CUPS connection and queue.">
        <LiveRefresh query={query} online={online} />
      </AdminPageTitle>
      <AdminState query={query} />
      {query.data && (
        <div className="admin-columns">
          <section className="card panel">
            <h2>Connection</h2>
            <PrinterSummary printer={printer} />
            {Array.isArray(printer?.activeJobs) && printer.activeJobs.length > 0 && (
              <>
                <h3>Current queue</h3>
                <ul className="record-list">
                  {printer.activeJobs.map((job, index) => (
                    <li key={job.id || job.cupsId || index}>
                      <strong>{job.id || job.cupsId || job.name || String(job)}</strong>
                      <small>{job.status}</small>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <PrinterForm printer={printer} online={online} changed={query.refresh} />
        </div>
      )}
      <AccessCard online={online} />
    </>
  );
}

function AccessCard({ online, onboardingUrl }) {
  const [qrFailed, setQrFailed] = useState(false);
  const [qrRevision, setQrRevision] = useState(0);
  return <section className="card panel qr-admin">
        <div>
          <span className="feature-icon">
            <QrCode />
          </span>
          <h2>Permanent kiosk QR</h2>
          <p className="muted">Open the display on the kiosk monitor or place a printed code next to the printer.</p>
          <div className="inline-actions admin-access-actions">
          <a className="button primary" href="/kiosk" target="_blank" rel="noopener noreferrer">
            <QrCode size={18} /> Open kiosk display
          </a>
          <a className="button secondary" href="/api/kiosk/qr" download="school-print-kiosk.png">
            <Download size={18} /> Download access QR
          </a>
          </div>
          {onboardingUrl && <p className="admin-access-url">QR destination: <a href={onboardingUrl} target="_blank" rel="noopener noreferrer">{onboardingUrl}</a></p>}
        </div>
        <div className="admin-qr-preview">
          {qrFailed ? <div className="admin-qr-error" role="alert">
            <p>Could not load the access QR.</p>
            <button className="button secondary" type="button" disabled={!online} onClick={() => { setQrFailed(false); setQrRevision(value => value + 1); }}>Reload QR</button>
          </div> : <img src={'/api/kiosk/qr?v=' + qrRevision} width="200" height="200" alt="Permanent kiosk access QR" onError={() => setQrFailed(true)} />}
        </div>
      </section>;
}

function AccessPage({ online, config }) {
  return <>
    <AdminPageTitle title="Kiosk access" text="Share the access QR and open the public displays." />
    <AccessCard online={online} onboardingUrl={config?.onboardingUrl} />
    <section className="card panel">
      <h2>Display shortcuts</h2>
      <p className="muted">Open each display on its designated monitor.</p>
      <div className="admin-display-links">
        <a href="/kiosk" target="_blank" rel="noopener noreferrer"><QrCode size={22} /><span><strong>Kiosk display</strong><small>Access QR, payment QR and customer instructions</small></span><ExternalLink size={16} /></a>
        <a href="/printer" target="_blank" rel="noopener noreferrer"><Printer size={22} /><span><strong>Printer display</strong><small>Full-screen print progress and printer status</small></span><ExternalLink size={16} /></a>
      </div>
    </section>
  </>;
}

function settingsDraft(config) {
  return {
    schoolName: config.schoolName,
    pricePerPage: (config.pricePerPage / 100).toFixed(2),
    maxCopies: config.maxCopies,
    maxFileMb: config.maxFileMb,
    maxPages: config.maxPages,
    retentionHours: config.retentionHours,
  };
}

function SettingsForm({ config, online, changed }) {
  const [settings, setSettings] = useState(() => settingsDraft(config));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  function update(key, value) {
    setSettings((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const price = String(settings.pricePerPage).trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(price)) throw new Error('Enter a price with no more than two decimal places.');
      const [rupees, fraction = ''] = price.split('.');
      const paisa = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
      if (!Number.isSafeInteger(paisa) || paisa < 1 || paisa > 100000) throw new Error('Price per page must be between NPR 0.01 and NPR 1,000.');
      const result = await api('/api/admin/settings', {
        method: 'PATCH',
        body: {
          schoolName: settings.schoolName.trim(),
          pricePerPage: paisa,
          maxCopies: Number(settings.maxCopies),
          maxFileMb: Number(settings.maxFileMb),
          maxPages: Number(settings.maxPages),
          retentionHours: Number(settings.retentionHours),
        },
      });
      setSettings(settingsDraft(result));
      setSaved(true);
      changed();
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card panel settings-form" onSubmit={save}>
      <label className="field">
        <span>School name</span>
        <input
          value={settings.schoolName}
          maxLength={120}
          required
          disabled={busy || !online}
          onChange={(event) => update('schoolName', event.target.value)}
        />
      </label>
      <div className="form-grid">
        {[
          ['pricePerPage', 'Price per page (NPR)', 0.01, 1000, 0.01],
          ['maxCopies', 'Maximum copies', 1, 100, 1],
          ['maxFileMb', 'Maximum upload (MB)', 1, 50, 1],
          ['maxPages', 'Maximum pages', 1, 500, 1],
          ['retentionHours', 'Document retention (hours)', 1, 8760, 1],
        ].map(([key, label, min, max, step]) => (
          <label className="field" key={key}>
            <span>{label}</span>
            <input
              type="number"
              min={min}
              max={max}
              step={step}
              required
              disabled={busy || !online}
              value={settings[key]}
              onChange={(event) => update(key, event.target.value)}
            />
          </label>
        ))}
      </div>
      <p className="muted">Price changes apply to new orders. Existing orders keep their original price.</p>
      <ErrorMessage message={error} />
      {saved && (
        <p className="notice notice-success" role="status">
          Settings saved.
        </p>
      )}
      <div className="inline-actions">
      <button type="submit" className="button primary" disabled={busy || !online}>
        {busy ? 'Saving…' : 'Save settings'}
      </button>
      <button type="button" className="button secondary" disabled={busy || !online} onClick={() => { setSettings(settingsDraft(config)); setSaved(false); setError(''); }}>Reset changes</button>
      </div>
    </form>
  );
}

function SettingsPage({ online, changed }) {
  const query = useAdminQuery('/api/admin/settings', online);
  return (
    <>
      <AdminPageTitle title="Settings" text="Manage the price and document limits." />
      <AdminState query={query} />
      {query.data && (
        <SettingsForm
          config={query.data}
          online={online}
          changed={() => {
            query.refresh();
            changed();
          }}
        />
      )}
    </>
  );
}

function ReportTable({ title, rows }) {
  return (
    <section className="card table-card">
      <h2 className="table-title">{title}</h2>
      {!rows?.length ? (
        <p className="empty">No orders in this period.</p>
      ) : (
        <div className="table-scroll" tabIndex={0} aria-label={title}>
          <table>
            <thead>
              <tr>
                <th>Period</th>
                <th>Orders</th>
                <th>Pages</th>
                <th>Copies</th>
                <th>Print failures</th>
                <th>Test amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.period || row.date || row.month || row.day || index}>
                  <td>{row.period || row.date || row.month || row.day}</td>
                  <td>{row.orders ?? row.totalOrders}</td>
                  <td>{row.pages ?? row.totalPages}</td>
                  <td>{row.copies ?? row.totalCopies}</td>
                  <td>{row.failedJobs}</td>
                  <td>{money(row.testAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Reports({ online }) {
  const [filters, setFilters] = useState({ from: '', to: '' });
  const [search, setSearch] = useState('');
  const query = useAdminQuery('/api/admin/reports?' + search, online);
  const report = query.data;
  return (
    <>
      <AdminPageTitle title="Reports" text="Daily and monthly activity in Nepal time.">
        <a className="button secondary" href={'/api/admin/reports.csv?' + search} download>
          <Download size={18} /> Export CSV
        </a>
      </AdminPageTitle>
      <div className="notice notice-warning">
        <strong>{TEST_LABEL}</strong>
      </div>
      <form
        className="card panel filters"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString());
          query.refresh();
        }}
      >
        <DateFilters {...filters} update={(key, value) => setFilters({ ...filters, [key]: value })} />
        <button className="button primary" type="submit" disabled={!online}>
          <CalendarDays size={18} /> Apply dates
        </button>
        <button className="button secondary" type="button" disabled={!online} onClick={() => { setFilters({ from: '', to: '' }); setSearch(''); query.refresh(); }}>Clear dates</button>
      </form>
      <p className="muted admin-report-note">Pages, copies and test amounts count test-paid orders. Dates use Asia/Kathmandu; CSV exports contain the matching order rows.</p>
      <AdminState query={query} />
      {report && (
        <>
          <StatGrid
            values={[
              ['Total pages', report.totalPages],
              ['Total copies', report.totalCopies],
              ['Failed jobs', report.failedJobs],
              ['Test transaction total', money(report.testAmount)],
            ]}
          />
          <ReportTable title="Daily activity" rows={report.daily} />
          <ReportTable title="Monthly activity" rows={report.monthly} />
        </>
      )}
    </>
  );
}

function Login({ online, onLogin, notice }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function login(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const account = await api('/api/admin/login', { method: 'POST', body: { username: username.trim(), password } });
      setPassword('');
      onLogin(account);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main id="main" tabIndex={-1} className="shell focused">
      <form className="card panel login-card" onSubmit={login}>
        <span className="feature-icon">
          <ShieldCheck />
        </span>
        <p className="eyebrow">STAFF ACCESS</p>
        <h1>Administrator sign in</h1>
        <p className="muted">Use your school kiosk admin account.</p>
        {notice && <p className="notice notice-warning" role="status">{notice}</p>}
        <label className="field">
          <span>Username</span>
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
            maxLength={64}
            disabled={busy || !online}
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
            maxLength={256}
            disabled={busy || !online}
          />
        </label>
        <ErrorMessage message={error} />
        <button className="button primary full" disabled={!online || busy} type="submit">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <a className="text-button" href="/">
          <ArrowLeft size={18} /> Back to kiosk
        </a>
      </form>
    </main>
  );
}

export default function Admin({ online }) {
  const [session, setSession] = useState('loading');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [section, setSection] = useState(() => {
    const key = window.location.hash.slice(1);
    return tabs.some(([tab]) => tab === key) ? key : 'overview';
  });
  const [account, setAccount] = useState(null);
  const [sessionNotice, setSessionNotice] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const sessionGeneration = useRef(0);
  const config = useAdminQuery('/api/config', online);

  useEffect(() => {
    function expire() {
      sessionGeneration.current += 1;
      if (session === 'active') setSessionNotice('Your session has expired. Sign in again to continue.');
      setAccount(null);
      setSession('signed-out');
    }
    function followHash() {
      const key = window.location.hash.slice(1);
      if (key === 'main') return;
      setSection(tabs.some(([tab]) => tab === key) ? key : 'overview');
    }
    window.addEventListener(SESSION_EXPIRED, expire);
    window.addEventListener('hashchange', followHash);
    return () => {
      window.removeEventListener(SESSION_EXPIRED, expire);
      window.removeEventListener('hashchange', followHash);
    };
  }, [session]);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const generation = sessionGeneration.current;
    let checking = false;
    async function checkSession() {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        const user = await sessionApi('/api/admin/session', { signal: controller.signal });
        if (controller.signal.aborted || generation !== sessionGeneration.current) return;
        setAccount(user);
        setSession('active');
        setError('');
      } catch (problem) {
        if (controller.signal.aborted || generation !== sessionGeneration.current || problem.name === 'AbortError') return;
        if (problem.status === 401 || problem.status === 403) {
          setAccount(null);
          if (session === 'active') setSessionNotice('Your session has expired. Sign in again to continue.');
        }
        setSession(current => problem.status === 401 || problem.status === 403 ? 'signed-out' : current === 'active' ? current : 'error');
        if (problem.status !== 401 && problem.status !== 403) setError(problem.message);
      } finally {
        checking = false;
      }
    }
    checkSession();
    return () => controller.abort();
  }, [online, revision]);

  useEffect(() => {
    if (session !== 'active' || !online) return;
    const recheck = () => { if (document.visibilityState === 'visible') setRevision(value => value + 1); };
    window.addEventListener('focus', recheck);
    const timer = setInterval(recheck, 60000);
    return () => { window.removeEventListener('focus', recheck); clearInterval(timer); };
  }, [session, online]);

  function navigate(key) {
    setSection(key);
    window.location.hash = key;
  }

  async function logout() {
    sessionGeneration.current += 1;
    setSigningOut(true);
    setError('');
    try {
      await api('/api/admin/logout', { method: 'POST', body: {} });
      setAccount(null);
      setSessionNotice('');
      setSession('signed-out');
    } catch (problem) {
      if (problem.status === 401) setSession('signed-out');
      else setError(problem.message);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <Header schoolName={config.data?.schoolName}>
        {session === 'active' && (
          <button className="button secondary" type="button" onClick={logout} disabled={!online || signingOut}>
            <LogOut size={17} aria-hidden="true" /> {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        )}
      </Header>
      {session === 'loading' && (
        <main id="main" tabIndex={-1} className="shell focused">
          <Loading>{online ? 'Checking admin session…' : 'Reconnect to check your admin session.'}</Loading>
        </main>
      )}
      {session === 'error' && (
        <main id="main" tabIndex={-1} className="shell focused">
          <ErrorMessage message={error}>
            <button className="text-button" type="button" onClick={() => setRevision((value) => value + 1)}>
              Try again
            </button>
          </ErrorMessage>
        </main>
      )}
      {session === 'signed-out' && (
        <Login
          online={online}
          notice={sessionNotice}
          onLogin={user => {
            sessionGeneration.current += 1;
            setAccount(user);
            setSessionNotice('');
            setError('');
            setSession('active');
          }}
        />
      )}
      {session === 'active' && (
        <div className="shell admin-shell">
          <nav className="admin-nav" aria-label="Administrator sections">
            <p className="admin-nav-label">WORKSPACE</p>
            {tabs.map(([key, label, Icon]) => (
              <button
                type="button"
                aria-current={section === key ? 'page' : undefined}
                onClick={() => navigate(key)}
                key={key}
              >
                <Icon size={19} aria-hidden="true" />
                {label}
              </button>
            ))}
            <div className="admin-nav-footer">
              <a href="/kiosk" target="_blank" rel="noopener noreferrer">Kiosk display <ExternalLink size={13} /></a>
              <a href="/printer" target="_blank" rel="noopener noreferrer">Printer display <ExternalLink size={13} /></a>
              {account?.username && <span><ShieldCheck size={14} /> {account.username}</span>}
            </div>
          </nav>
          <main id="main" tabIndex={-1} className="admin-main">
            <ErrorMessage message={error} />
            {section === 'overview' && <Overview online={online} navigate={navigate} />}
            {['orders', 'payments', 'jobs'].includes(section) && (
              <Orders key={section} mode={section} online={online} />
            )}
            {section === 'printer' && <PrinterPage online={online} />}
            {section === 'settings' && <SettingsPage online={online} changed={config.refresh} />}
            {section === 'reports' && <Reports online={online} />}
            {section === 'access' && <AccessPage online={online} config={config.data} />}
          </main>
        </div>
      )}
    </>
  );
}

