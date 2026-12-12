import React, { useEffect, useState } from 'react';
import PDFViewer from './PDFViewer';
import { fetchLoadRateConfirmation } from '../services/api';
import './RateConfirmationModal.css';

async function readPdfError(error) {
  const data = error?.response?.data;
  if (data && typeof data.text === 'function') {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.error) return parsed.error;
    } catch (parseError) {
      return 'Failed to load rate confirmation';
    }
  }
  return data?.error || error?.message || 'Failed to load rate confirmation';
}

const RateConfirmationModal = ({ loadId, loadNumber, onClose }) => {
  const [pdfUrl, setPdfUrl] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!loadId) return undefined;
    let cancelled = false;
    let objectUrl = null;

    const loadPdf = async () => {
      setLoading(true);
      setError('');
      setPdfUrl(null);
      try {
        const blob = await fetchLoadRateConfirmation(loadId);
        const preview = await blob.slice(0, 32).text();
        if (preview.trim().startsWith('<')) {
          throw new Error('Rate confirmation file could not be loaded');
        }
        const pdfBlob = blob.type === 'application/pdf'
          ? blob
          : new Blob([blob], { type: 'application/pdf' });
        objectUrl = window.URL.createObjectURL(pdfBlob);
        if (cancelled) {
          window.URL.revokeObjectURL(objectUrl);
          return;
        }
        setPdfUrl(objectUrl);
      } catch (loadError) {
        if (!cancelled) setError(await readPdfError(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadPdf();
    return () => {
      cancelled = true;
      if (objectUrl) window.URL.revokeObjectURL(objectUrl);
    };
  }, [loadId]);

  if (!loadId) return null;

  const label = loadNumber != null && loadNumber !== '' ? String(loadNumber) : '';
  const docTitle = label ? `Rate confirmation — Load #${label}` : 'Rate confirmation';

  return (
    <div className="rate-confirmation-modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="rate-confirmation-modal-shell"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rate-confirmation-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rate-confirmation-modal-header">
          <h3 id="rate-confirmation-modal-title">{docTitle}</h3>
          <button type="button" className="rate-confirmation-modal-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="rate-confirmation-modal-body">
          {loading && <p className="rate-confirmation-modal-status">Loading rate confirmation...</p>}
          {error && <p className="rate-confirmation-modal-status error">{error}</p>}
          {pdfUrl && (
            <PDFViewer pdfUrl={pdfUrl} invoiceNumber={label || loadId} documentTitle={docTitle} />
          )}
        </div>
      </div>
    </div>
  );
};

export default RateConfirmationModal;
