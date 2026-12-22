import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { checkAuth, login } from '../services/api';
import { carrierUrl, getSite, officeUrl } from '../utils/site';
import { useI18n } from '../i18n';
import LanguageToggle from '../components/LanguageToggle';
import './LoginPage.css';

const LoginPage = ({ onLogin }) => {
  const site = getSite();
  const isCarrierSite = site === 'carrier';
  const { t, tError } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const checkAuthentication = async () => {
      try {
        const result = await checkAuth();
        if (!result.authenticated) return;
        const carrierSession = result.role === 'carrier';
        if (isCarrierSite && carrierSession) {
          if (onLogin) onLogin(result);
          navigate('/dashboard');
        } else if (!isCarrierSite && !carrierSession) {
          if (onLogin) onLogin(result);
          navigate('/upload');
        }
      } catch (authError) {
        // Not authenticated, stay on login page
      }
    };
    checkAuthentication();
  }, [navigate, onLogin, isCarrierSite]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const trimmedUsername = username.trim();
    if (isCarrierSite && !trimmedUsername) {
      setError('Enter your username');
      setLoading(false);
      return;
    }

    try {
      const result = await login(password, isCarrierSite ? trimmedUsername : '');
      if (result.success) {
        if (onLogin) onLogin(result);
        navigate(isCarrierSite ? '/dashboard' : '/upload');
      }
    } catch (submitError) {
      setError(submitError.response?.data?.error || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`login-page${isCarrierSite ? ' carrier-login' : ''}`}>
      {isCarrierSite ? (
        <div className="login-lang">
          <LanguageToggle />
        </div>
      ) : null}
      <div className="login-container">
        <h1>{isCarrierSite ? t('login.title') : 'Invoicing'}</h1>
        <p className="login-subtitle">
          {isCarrierSite ? 'carriers.spotrans.com' : 'invoice.spotrans.com'}
        </p>
        <form onSubmit={handleSubmit} className="login-form">
          {isCarrierSite && (
            <div className="form-group">
              <label htmlFor="username">{t('login.username')}</label>
              <input
                type="text"
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t('login.usernamePlaceholder')}
                autoComplete="username"
                required
                autoFocus
              />
            </div>
          )}
          <div className="form-group">
            <label htmlFor="password">{isCarrierSite ? t('login.password') : 'Password'}</label>
            <input
              type="password"
              id="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isCarrierSite ? t('login.passwordPlaceholder') : 'Password'}
              autoComplete="current-password"
              required
              autoFocus={!isCarrierSite}
            />
          </div>
          {error && <div className="error-message">{isCarrierSite ? tError(error) : error}</div>}
          <button type="submit" disabled={loading} className="login-button">
            {isCarrierSite
              ? (loading ? t('login.loggingIn') : t('login.login'))
              : (loading ? 'Logging in...' : 'Login')}
          </button>
          <p className="login-hint">
            {isCarrierSite
              ? t('login.hint')
              : 'Office sign in uses the shared password.'}
          </p>
          <a className="login-site-link" href={isCarrierSite ? officeUrl() : carrierUrl()}>
            {isCarrierSite ? t('login.officeSignIn') : 'Carrier portal'}
          </a>
        </form>
      </div>
    </div>
  );
};

export default LoginPage;
