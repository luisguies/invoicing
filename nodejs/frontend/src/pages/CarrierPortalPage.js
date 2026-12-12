import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  fetchCarrierInvoicePdf,
  fetchCarrierRateConfirmation,
  getCarrierInvoices,
  getCarrierLoads,
  getCarrierPayments,
  getCarrierSummary,
  submitCarrierPaymentProof
} from '../services/api';
import { formatDate } from '../utils/dateUtils';
import PDFViewer from '../components/PDFViewer';
import './CarrierPortalPage.css';

const EMPTY_FILTERS = { status: 'all', q: '', dateFrom: '', dateTo: '' };

const formatMoney = (value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '$0.00';
  return amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
};

const place = (city, state) => {
  const cityText = (city || '').trim();
  const stateText = (state || '').trim();
  if (cityText && stateText) return `${cityText}, ${stateText}`;
  return cityText || stateText || '—';
};

const loadStatusLabel = {
  open: 'Open',
  confirmed: 'Confirmed',
  invoiced: 'Invoiced',
  cancelled: 'Cancelled'
};

async function readApiError(error, fallback) {
  if (error?.response?.status === 401) window.location.reload();
  const data = error?.response?.data;
  if (data && typeof data.text === 'function') {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.error) return parsed.error;
    } catch (parseError) {
      return fallback;
    }
  }
  return data?.error || error?.message || fallback;
}

function downloadBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

const sectionFromPath = (pathname) => {
  if (pathname === '/my-invoices') return 'invoices';
  if (pathname === '/my-payments') return 'payments';
  if (pathname === '/my-loads') return 'loads';
  return 'overview';
};

const CarrierPortalPage = () => {
  const location = useLocation();
  const section = sectionFromPath(location.pathname);
  const [summary, setSummary] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loads, setLoads] = useState([]);
  const [invoiceFilters, setInvoiceFilters] = useState(EMPTY_FILTERS);
  const [paymentFilters, setPaymentFilters] = useState(EMPTY_FILTERS);
  const [loadFilters, setLoadFilters] = useState(EMPTY_FILTERS);
  const [invoiceDraft, setInvoiceDraft] = useState(EMPTY_FILTERS);
  const [paymentDraft, setPaymentDraft] = useState(EMPTY_FILTERS);
  const [loadDraft, setLoadDraft] = useState(EMPTY_FILTERS);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pdf, setPdf] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [proofInvoice, setProofInvoice] = useState(null);
  const [proofError, setProofError] = useState('');
  const [proofMessage, setProofMessage] = useState('');

  useEffect(() => {
    return () => {
      if (pdf?.url) window.URL.revokeObjectURL(pdf.url);
    };
  }, [pdf]);

  useEffect(() => {
    let cancelled = false;
    const loadSummary = async () => {
      if (section === 'overview') {
        setLoading(true);
        setError('');
      }
      try {
        const data = await getCarrierSummary();
        if (!cancelled) setSummary(data);
      } catch (err) {
        if (!cancelled && section === 'overview') {
          setError(await readApiError(err, 'Failed to load dashboard'));
        }
      } finally {
        if (!cancelled && section === 'overview') setLoading(false);
      }
    };
    loadSummary();
    return () => {
      cancelled = true;
    };
  }, [section, refreshKey]);

  useEffect(() => {
    if (section !== 'invoices') return undefined;
    let cancelled = false;
    const loadInvoices = async () => {
      setLoading(true);
      setError('');
      try {
        const data = await getCarrierInvoices(invoiceFilters);
        if (!cancelled) setInvoices(data);
      } catch (err) {
        if (!cancelled) setError(await readApiError(err, 'Failed to load invoices'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadInvoices();
    return () => {
      cancelled = true;
    };
  }, [section, invoiceFilters, refreshKey]);

  useEffect(() => {
    if (section !== 'payments') return undefined;
    let cancelled = false;
    const loadPayments = async () => {
      setLoading(true);
      setError('');
      try {
        const data = await getCarrierPayments(paymentFilters);
        if (!cancelled) setPayments(data);
      } catch (err) {
        if (!cancelled) setError(await readApiError(err, 'Failed to load payments'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadPayments();
    return () => {
      cancelled = true;
    };
  }, [section, paymentFilters, refreshKey]);

  useEffect(() => {
    if (section !== 'loads') return undefined;
    let cancelled = false;
    const loadLoads = async () => {
      setLoading(true);
      setError('');
      try {
        const data = await getCarrierLoads(loadFilters);
        if (!cancelled) setLoads(data);
      } catch (err) {
        if (!cancelled) setError(await readApiError(err, 'Failed to load loads'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadLoads();
    return () => {
      cancelled = true;
    };
  }, [section, loadFilters, refreshKey]);

  const openInvoicePdf = async (invoice, download) => {
    setBusyId(invoice._id);
    setError('');
    try {
      const blob = await fetchCarrierInvoicePdf(invoice._id);
      const filename = `${invoice.invoice_number || 'invoice'}.pdf`;
      if (download) {
        downloadBlob(blob, filename);
      } else {
        setPdf({ url: window.URL.createObjectURL(blob), title: filename });
      }
    } catch (err) {
      setError(await readApiError(err, 'Failed to open invoice'));
    } finally {
      setBusyId(null);
    }
  };

  const openRateConfirmation = async (load, download) => {
    setBusyId(load._id);
    setError('');
    try {
      const blob = await fetchCarrierRateConfirmation(load._id);
      const filename = `rate-confirmation-${load.load_number || load._id}.pdf`;
      if (download) {
        downloadBlob(blob, filename);
      } else {
        setPdf({ url: window.URL.createObjectURL(blob), title: `Rate confirmation ${load.load_number}` });
      }
    } catch (err) {
      setError(await readApiError(err, 'Failed to open rate confirmation'));
    } finally {
      setBusyId(null);
    }
  };

  const openPaymentProof = (invoice) => {
    setProofError('');
    setProofInvoice(invoice);
  };

  const submitPaymentProof = async (file) => {
    if (!proofInvoice) return;
    setBusyId(proofInvoice._id);
    setProofError('');
    setProofMessage('');
    try {
      await submitCarrierPaymentProof(proofInvoice._id, file);
      setProofMessage(`Payment proof submitted for ${proofInvoice.invoice_number}. The office will confirm it.`);
      setProofInvoice(null);
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setProofError(await readApiError(err, 'Failed to upload payment proof'));
    } finally {
      setBusyId(null);
    }
  };

  const title = section === 'invoices'
    ? 'Invoices'
    : section === 'payments'
      ? 'Payments'
      : section === 'loads'
        ? 'Loads'
        : 'Dashboard';

  return (
    <div className="carrier-portal">
      <div className="portal-header">
        <div>
          <h2>{title}</h2>
          <p>
            {summary?.carrier?.name
              ? `${summary.carrier.name}${summary.account?.display_name ? ` · Signed in as ${summary.account.display_name}` : ''}`
              : 'Your company’s invoices, payments, loads, and rate confirmations.'}
          </p>
        </div>
        <button type="button" className="portal-refresh" onClick={() => setRefreshKey((key) => key + 1)}>
          Refresh
        </button>
      </div>

      {error && <div className="portal-error">{error}</div>}
      {proofMessage && <div className="portal-success">{proofMessage}</div>}
      {loading ? <div className="portal-loading">Loading...</div> : null}

      {!loading && section === 'overview' && summary && (
        <>
          <div className="stat-grid">
            <Link to="/my-loads" className="stat-card">
              <span>Open loads</span>
              <strong>{summary.stats.open_loads}</strong>
            </Link>
            <Link to="/my-invoices" className="stat-card">
              <span>Open invoices</span>
              <strong>{summary.stats.open_invoices}</strong>
            </Link>
            <Link to="/my-invoices" className="stat-card">
              <span>Outstanding</span>
              <strong>{formatMoney(summary.stats.outstanding)}</strong>
            </Link>
            <Link to="/my-payments" className="stat-card">
              <span>Paid</span>
              <strong>{formatMoney(summary.stats.paid_total)}</strong>
            </Link>
          </div>

          <div className="portal-columns">
            <section>
              <h3>Recent invoices</h3>
              <InvoiceTable
                invoices={summary.recent_invoices}
                busyId={busyId}
                onView={(invoice) => openInvoicePdf(invoice, false)}
                onDownload={(invoice) => openInvoicePdf(invoice, true)}
                onSubmitPayment={openPaymentProof}
                empty="No invoices yet."
              />
            </section>
            <section>
              <h3>Recent payments</h3>
              <PaymentTable
                payments={summary.recent_payments}
                busyId={busyId}
                onView={(payment) => openInvoicePdf({
                  _id: payment.invoice_id,
                  invoice_number: payment.invoice_number
                }, false)}
                empty="No payments recorded yet."
              />
            </section>
          </div>

          <section className="portal-section">
            <h3>Recent loads</h3>
            <LoadTable
              loads={summary.recent_loads}
              busyId={busyId}
              onView={(load) => openRateConfirmation(load, false)}
              onDownload={(load) => openRateConfirmation(load, true)}
              empty="No loads yet."
            />
          </section>
        </>
      )}

      {!loading && section === 'invoices' && (
        <>
          <form
            className="portal-filters"
            onSubmit={(event) => {
              event.preventDefault();
              setInvoiceFilters(invoiceDraft);
              setRefreshKey((key) => key + 1);
            }}
          >
            <select
              value={invoiceDraft.status}
              onChange={(event) => setInvoiceDraft({ ...invoiceDraft, status: event.target.value })}
            >
              <option value="all">All invoices</option>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partial</option>
              <option value="paid">Paid</option>
            </select>
            <input
              type="date"
              value={invoiceDraft.dateFrom}
              onChange={(event) => setInvoiceDraft({ ...invoiceDraft, dateFrom: event.target.value })}
              aria-label="From date"
            />
            <input
              type="date"
              value={invoiceDraft.dateTo}
              onChange={(event) => setInvoiceDraft({ ...invoiceDraft, dateTo: event.target.value })}
              aria-label="To date"
            />
            <button type="submit">Search</button>
          </form>
          <InvoiceTable
            invoices={invoices}
            busyId={busyId}
            onView={(invoice) => openInvoicePdf(invoice, false)}
            onDownload={(invoice) => openInvoicePdf(invoice, true)}
            onSubmitPayment={openPaymentProof}
            empty="No invoices match this search."
          />
        </>
      )}

      {!loading && section === 'payments' && (
        <>
          <form
            className="portal-filters"
            onSubmit={(event) => {
              event.preventDefault();
              setPaymentFilters(paymentDraft);
              setRefreshKey((key) => key + 1);
            }}
          >
            <select
              value={paymentDraft.status}
              onChange={(event) => setPaymentDraft({ ...paymentDraft, status: event.target.value })}
            >
              <option value="all">All payments</option>
              <option value="paid">Paid in full</option>
              <option value="partial">Partial</option>
            </select>
            <input
              type="date"
              value={paymentDraft.dateFrom}
              onChange={(event) => setPaymentDraft({ ...paymentDraft, dateFrom: event.target.value })}
              aria-label="From date"
            />
            <input
              type="date"
              value={paymentDraft.dateTo}
              onChange={(event) => setPaymentDraft({ ...paymentDraft, dateTo: event.target.value })}
              aria-label="To date"
            />
            <button type="submit">Search</button>
          </form>
          <PaymentTable
            payments={payments}
            busyId={busyId}
            onView={(payment) => openInvoicePdf({
              _id: payment.invoice_id,
              invoice_number: payment.invoice_number
            }, false)}
            empty="No payments match this search."
          />
        </>
      )}

      {!loading && section === 'loads' && (
        <>
          <form
            className="portal-filters"
            onSubmit={(event) => {
              event.preventDefault();
              setLoadFilters(loadDraft);
              setRefreshKey((key) => key + 1);
            }}
          >
            <input
              type="text"
              value={loadDraft.q}
              onChange={(event) => setLoadDraft({ ...loadDraft, q: event.target.value })}
              placeholder="Load number"
            />
            <select
              value={loadDraft.status}
              onChange={(event) => setLoadDraft({ ...loadDraft, status: event.target.value })}
            >
              <option value="all">All loads</option>
              <option value="open">Open</option>
              <option value="invoiced">Invoiced</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <input
              type="date"
              value={loadDraft.dateFrom}
              onChange={(event) => setLoadDraft({ ...loadDraft, dateFrom: event.target.value })}
              aria-label="Pickup from"
            />
            <input
              type="date"
              value={loadDraft.dateTo}
              onChange={(event) => setLoadDraft({ ...loadDraft, dateTo: event.target.value })}
              aria-label="Pickup to"
            />
            <button type="submit">Search</button>
          </form>
          <LoadTable
            loads={loads}
            busyId={busyId}
            onView={(load) => openRateConfirmation(load, false)}
            onDownload={(load) => openRateConfirmation(load, true)}
            empty="No loads match this search."
          />
        </>
      )}

      {pdf && (
        <div className="carrier-pdf-modal">
          <div className="carrier-pdf-header">
            <h3>{pdf.title}</h3>
            <button type="button" onClick={() => setPdf(null)} aria-label="Close">×</button>
          </div>
          <PDFViewer pdfUrl={pdf.url} documentTitle={pdf.title} />
        </div>
      )}

      {proofInvoice && (
        <PaymentProofModal
          key={proofInvoice._id}
          invoice={proofInvoice}
          busy={busyId === proofInvoice._id}
          error={proofError}
          onClose={() => {
            if (busyId === proofInvoice._id) return;
            setProofInvoice(null);
            setProofError('');
          }}
          onSubmit={submitPaymentProof}
        />
      )}
    </div>
  );
};

function InvoiceTable({ invoices, busyId, onView, onDownload, onSubmitPayment, empty }) {
  if (!invoices || invoices.length === 0) return <p className="portal-empty">{empty}</p>;
  return (
    <div className="portal-table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Invoice</th>
            <th>Loads</th>
            <th>Total</th>
            <th>Paid</th>
            <th>Remaining</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => (
            <tr key={invoice._id}>
              <td data-label="Date">{formatDate(invoice.invoice_date) || '—'}</td>
              <td data-label="Invoice">{invoice.invoice_number}</td>
              <td data-label="Loads">{invoice.load_count}</td>
              <td data-label="Total">{formatMoney(invoice.total)}</td>
              <td data-label="Paid">
                {invoice.paid ? (
                  <span className="portal-badge paid">Paid{invoice.paid_date ? ` ${formatDate(invoice.paid_date)}` : ''}</span>
                ) : invoice.partial ? (
                  <span className="portal-badge partial">Partial {formatMoney(invoice.paid_amount)}</span>
                ) : (
                  <span className="portal-badge unpaid">Unpaid</span>
                )}
                {invoice.payment_submitted && !invoice.paid ? (
                  <span className="portal-badge submitted">Proof submitted</span>
                ) : null}
              </td>
              <td data-label="Remaining">{formatMoney(invoice.remaining)}</td>
              <td data-label="Actions" className="portal-actions">
                <button type="button" onClick={() => onView(invoice)} disabled={busyId === invoice._id}>View</button>
                <button type="button" onClick={() => onDownload(invoice)} disabled={busyId === invoice._id}>Download</button>
                {onSubmitPayment && !invoice.paid && invoice.remaining > 0 ? (
                  <button
                    type="button"
                    className="portal-pay-btn"
                    onClick={() => onSubmitPayment(invoice)}
                    disabled={busyId === invoice._id}
                  >
                    {invoice.payment_submitted ? 'Replace proof' : 'Submit payment'}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaymentTable({ payments, busyId, onView, empty }) {
  if (!payments || payments.length === 0) return <p className="portal-empty">{empty}</p>;
  return (
    <div className="portal-table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th>Paid date</th>
            <th>Invoice</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Remaining</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {payments.map((payment) => (
            <tr key={`${payment.invoice_id}-${payment.paid_date || ''}`}>
              <td data-label="Paid date">{formatDate(payment.paid_date) || '—'}</td>
              <td data-label="Invoice">{payment.invoice_number}</td>
              <td data-label="Amount">{formatMoney(payment.amount)}</td>
              <td data-label="Status">
                <span className={`portal-badge ${payment.status === 'paid' ? 'paid' : 'partial'}`}>
                  {payment.status === 'paid' ? 'Paid' : 'Partial'}
                </span>
              </td>
              <td data-label="Remaining">{formatMoney(payment.remaining)}</td>
              <td data-label="Actions" className="portal-actions">
                <button type="button" onClick={() => onView(payment)} disabled={busyId === payment.invoice_id}>
                  View invoice
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LoadTable({ loads, busyId, onView, onDownload, empty }) {
  if (!loads || loads.length === 0) return <p className="portal-empty">{empty}</p>;
  return (
    <div className="portal-table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th>Load</th>
            <th>Pickup</th>
            <th>Delivery</th>
            <th>Lane</th>
            <th>Driver</th>
            <th>Pay</th>
            <th>Status</th>
            <th>Rate confirmation</th>
          </tr>
        </thead>
        <tbody>
          {loads.map((load) => (
            <tr key={load._id}>
              <td data-label="Load">
                {load.load_number}
                {load.tonu ? <span className="portal-badge tonu">TONU</span> : null}
              </td>
              <td data-label="Pickup">{formatDate(load.pickup_date) || '—'}</td>
              <td data-label="Delivery">{formatDate(load.delivery_date) || '—'}</td>
              <td data-label="Lane">
                {place(load.pickup_city, load.pickup_state)} → {place(load.delivery_city, load.delivery_state)}
              </td>
              <td data-label="Driver">{load.driver_name || '—'}</td>
              <td data-label="Pay">{formatMoney(load.total_pay)}</td>
              <td data-label="Status">
                <span className={`portal-badge ${load.status}`}>{loadStatusLabel[load.status] || load.status}</span>
              </td>
              <td data-label="Rate confirmation" className="portal-actions">
                {load.has_rate_confirmation ? (
                  <>
                    <button type="button" onClick={() => onView(load)} disabled={busyId === load._id}>View</button>
                    <button type="button" onClick={() => onDownload(load)} disabled={busyId === load._id}>Download</button>
                  </>
                ) : (
                  <span className="portal-muted">No file</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default CarrierPortalPage;

const PROOF_FILE_PATTERN = /\.(jpe?g|png|gif|webp|bmp|tiff?|heic|heif|pdf)$/i;

function PaymentProofModal({ invoice, busy, error, onClose, onSubmit }) {
  const [file, setFile] = useState(null);
  const [localError, setLocalError] = useState('');

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!file) {
      setLocalError('Choose a photo or PDF of the payment.');
      return;
    }
    const allowedType = file.type === 'application/pdf' || file.type.startsWith('image/');
    if (!PROOF_FILE_PATTERN.test(file.name || '') && !allowedType) {
      setLocalError('Upload a JPG, PNG, GIF, WEBP, or PDF.');
      return;
    }
    if (file.type === 'image/svg+xml') {
      setLocalError('Upload a JPG, PNG, GIF, WEBP, or PDF.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setLocalError('File must be 15 MB or smaller.');
      return;
    }
    setLocalError('');
    onSubmit(file);
  };

  return (
    <div className="proof-modal-overlay" role="presentation" onClick={onClose}>
      <form
        className="proof-modal"
        onClick={(event) => event.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <h3>{invoice.payment_submitted ? 'Replace payment proof' : 'Submit payment proof'}</h3>
        <p>
          Invoice <strong>{invoice.invoice_number}</strong>
        </p>
        <p>Amount due: <strong>{formatMoney(invoice.remaining)}</strong></p>
        <p className="proof-modal-note">
          Upload a photo or PDF showing the payment. The office will review it and confirm the invoice.
        </p>
        <label htmlFor="payment-proof-file">Proof of payment</label>
        <input
          id="payment-proof-file"
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp,image/bmp,image/heic,image/heif,.jpg,.jpeg,.png,.gif,.webp,.bmp,.pdf,application/pdf"
          onChange={(event) => {
            setFile(event.target.files && event.target.files[0] ? event.target.files[0] : null);
            setLocalError('');
          }}
        />
        {(localError || error) && <div className="portal-error">{localError || error}</div>}
        <div className="proof-modal-actions">
          <button type="button" className="proof-cancel" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="portal-pay-btn" disabled={busy}>
            {busy ? 'Uploading...' : 'Submit'}
          </button>
        </div>
      </form>
    </div>
  );
}
