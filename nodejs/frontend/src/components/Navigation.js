import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { logout } from '../services/api';
import './Navigation.css';

const STAFF_LINKS = [
  { to: '/upload', label: 'Upload', active: (pathname) => pathname === '/upload' },
  { to: '/list', label: 'Loads', active: (pathname) => pathname === '/list' },
  { to: '/loads/new', label: 'Create Load', active: (pathname) => pathname === '/loads/new' },
  { to: '/print', label: 'Invoices', active: (pathname) => pathname.startsWith('/print') },
  { to: '/upload-old-invoices', label: 'Upload Old Invoices', active: (pathname) => pathname === '/upload-old-invoices' },
  { to: '/invoiced-loads', label: 'Invoiced Loads', active: (pathname) => pathname === '/invoiced-loads' },
  { to: '/calendar', label: 'Calendar', active: (pathname) => pathname === '/calendar' },
  { to: '/company-load-log', label: 'Company Load Log', active: (pathname) => pathname === '/company-load-log' },
  { to: '/sub-dispatcher-report', label: 'Sub-dispatcher Report', active: (pathname) => pathname === '/sub-dispatcher-report' },
  { to: '/driver-board', label: 'Driver board', active: (pathname) => pathname === '/driver-board' },
  { to: '/tools/load-invoice-creator', label: 'Load Invoice Creator', active: (pathname) => pathname === '/tools/load-invoice-creator' },
  { to: '/settings', label: 'Settings', active: (pathname) => pathname.startsWith('/settings') }
];

const CARRIER_LINKS = [
  { to: '/dashboard', label: 'Dashboard', active: (pathname) => pathname === '/dashboard' },
  { to: '/my-invoices', label: 'Invoices', active: (pathname) => pathname === '/my-invoices' },
  { to: '/my-payments', label: 'Payments', active: (pathname) => pathname === '/my-payments' },
  { to: '/my-loads', label: 'Loads', active: (pathname) => pathname === '/my-loads' }
];

const Navigation = ({ account }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const isCarrier = account?.role === 'carrier';
  const links = isCarrier ? CARRIER_LINKS : STAFF_LINKS;

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/');
      window.location.reload();
    } catch (error) {
      console.error('Logout failed:', error);
    }
  };

  const closeMenu = () => {
    setMenuOpen(false);
  };

  return (
    <nav className="navigation">
      <div className="nav-container">
        <h1 className={`nav-title${isCarrier ? ' carrier-title' : ''}`}>
          {isCarrier ? (account.carrierName || 'Carrier Portal') : 'Invoicing System'}
        </h1>
        <button
          className="nav-toggle"
          onClick={() => setMenuOpen((prevOpen) => !prevOpen)}
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen}
          aria-controls="navigation-links"
          type="button"
        >
          <span className="nav-toggle-line"></span>
          <span className="nav-toggle-line"></span>
          <span className="nav-toggle-line"></span>
        </button>
        <div id="navigation-links" className={`nav-links ${menuOpen ? 'open' : ''}`}>
          {links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className={link.active(location.pathname) ? 'active' : ''}
              onClick={closeMenu}
            >
              {link.label}
            </Link>
          ))}
          <button onClick={handleLogout} className="logout-btn" type="button">
            Logout
          </button>
        </div>
      </div>
    </nav>
  );
};

export default Navigation;

