import React, { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Navigation from './components/Navigation';
import LoginPage from './pages/LoginPage';
import UploadPage from './pages/UploadPage';
import UploadOldInvoicesPage from './pages/UploadOldInvoicesPage';
import ListPage from './pages/ListPage';
import CreateLoadPage from './pages/CreateLoadPage';
import PrintPage from './pages/PrintPage';
import SettingsPage from './pages/SettingsPage';
import LoadInvoiceCreatorPage from './pages/LoadInvoiceCreatorPage';
import InvoicedLoadsPage from './pages/InvoicedLoadsPage';
import CalendarPage from './pages/CalendarPage';
import CompanyLoadLogPage from './pages/CompanyLoadLogPage';
import SubDispatcherReportPage from './pages/SubDispatcherReportPage';
import DriverBoardPage from './pages/DriverBoardPage';
import CarrierPortalPage from './pages/CarrierPortalPage';
import { checkAuth } from './services/api';
import { getSite } from './utils/site';
import { useI18n } from './i18n';
import './App.css';

function normalizeAuth(result) {
  if (!result || (!result.authenticated && !result.success)) return null;
  return {
    authenticated: true,
    role: result.role === 'carrier' ? 'carrier' : 'staff',
    username: result.username || '',
    displayName: result.displayName || result.username || '',
    carrierId: result.carrierId || '',
    carrierName: result.carrierName || ''
  };
}

function App() {
  const { t } = useI18n();
  const [auth, setAuth] = useState(null);
  const [loading, setLoading] = useState(true);
  const site = getSite();
  const isCarrierSite = site === 'carrier';

  useEffect(() => {
    const verifyAuth = async () => {
      try {
        const result = await checkAuth();
        setAuth(normalizeAuth(result));
      } catch (error) {
        setAuth(null);
      } finally {
        setLoading(false);
      }
    };
    verifyAuth();
  }, []);

  if (loading) {
    return <div className="loading-screen">{isCarrierSite ? t('common.loading') : 'Loading...'}</div>;
  }
  const signedIn = isCarrierSite
    ? auth?.role === 'carrier'
    : Boolean(auth && auth.role !== 'carrier');

  return (
    <Router>
      <div className="App">
        {signedIn ? (
          <>
            <Navigation account={auth} />
            <main className="main-content">
              {isCarrierSite ? (
                <Routes>
                  <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  <Route path="/dashboard" element={<CarrierPortalPage />} />
                  <Route path="/my-invoices" element={<CarrierPortalPage />} />
                  <Route path="/my-payments" element={<CarrierPortalPage />} />
                  <Route path="/my-loads" element={<CarrierPortalPage />} />
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
              ) : (
                <Routes>
                  <Route path="/" element={<Navigate to="/upload" replace />} />
                  <Route path="/upload" element={<UploadPage />} />
                  <Route path="/upload-old-invoices" element={<UploadOldInvoicesPage />} />
                  <Route path="/list" element={<ListPage />} />
                  <Route path="/loads/new" element={<CreateLoadPage />} />
                  <Route path="/tools/load-invoice-creator" element={<LoadInvoiceCreatorPage />} />
                  <Route path="/invoiced-loads" element={<InvoicedLoadsPage />} />
                  <Route path="/calendar" element={<CalendarPage />} />
                  <Route path="/company-load-log" element={<CompanyLoadLogPage />} />
                  <Route path="/sub-dispatcher-report" element={<SubDispatcherReportPage />} />
                  <Route path="/driver-board" element={<DriverBoardPage />} />
                  <Route path="/print" element={<PrintPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Routes>
              )}
            </main>
          </>
        ) : (
          <Routes>
            <Route path="*" element={<LoginPage onLogin={(result) => setAuth(normalizeAuth(result))} />} />
          </Routes>
        )}
      </div>
    </Router>
  );
}

export default App;
