import React from 'react';
import { useI18n } from '../i18n';
import './LanguageToggle.css';

function UsFlag() {
  return (
    <svg className="lang-flag" viewBox="0 0 22 16" aria-hidden="true" focusable="false">
      <rect width="22" height="16" fill="#bf0a30" />
      <rect y="1.23" width="22" height="1.23" fill="#fff" />
      <rect y="3.69" width="22" height="1.23" fill="#fff" />
      <rect y="6.15" width="22" height="1.23" fill="#fff" />
      <rect y="8.62" width="22" height="1.23" fill="#fff" />
      <rect y="11.08" width="22" height="1.23" fill="#fff" />
      <rect y="13.54" width="22" height="1.23" fill="#fff" />
      <rect width="9" height="8.6" fill="#002868" />
    </svg>
  );
}

function SpainFlag() {
  return (
    <svg className="lang-flag" viewBox="0 0 22 16" aria-hidden="true" focusable="false">
      <rect width="22" height="16" fill="#c60b1e" />
      <rect y="4" width="22" height="8" fill="#ffc400" />
    </svg>
  );
}

const LanguageToggle = () => {
  const { language, toggleLanguage, t } = useI18n();
  const label = t('nav.switchLanguage');

  return (
    <button
      type="button"
      className="lang-toggle"
      onClick={toggleLanguage}
      aria-label={label}
      title={label}
    >
      {language === 'es' ? <SpainFlag /> : <UsFlag />}
    </button>
  );
};

export default LanguageToggle;
