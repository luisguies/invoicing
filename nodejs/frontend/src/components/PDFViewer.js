import React, { useState } from 'react';
import './PDFViewer.css';

const PDFViewer = ({
  pdfUrl,
  invoiceNumber,
  documentTitle,
  loadingLabel = 'Loading PDF...',
  errorLabel = 'Failed to load PDF'
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const handleLoad = () => {
    setLoading(false);
  };

  const handleError = () => {
    setLoading(false);
    setError(true);
  };

  return (
    <div className="pdf-viewer">
      {loading && (
        <div className="pdf-loading">
          <div className="spinner"></div>
          <p>{loadingLabel}</p>
        </div>
      )}
      {error && (
        <div className="pdf-error">
          <p>{errorLabel}</p>
        </div>
      )}
      <iframe
        src={pdfUrl}
        title={documentTitle || `Invoice ${invoiceNumber}`}
        className="pdf-iframe"
        onLoad={handleLoad}
        onError={handleError}
        style={{ display: error ? 'none' : 'block' }}
      />
    </div>
  );
};

export default PDFViewer;

