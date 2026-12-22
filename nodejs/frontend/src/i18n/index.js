import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { getSite } from '../utils/site';
import en from './en';
import es from './es';

const STORAGE_KEY = 'carrier-language';
const dictionaries = { en, es };

const LanguageContext = createContext(null);

function lookup(dict, key) {
  return key.split('.').reduce((node, part) => (
    node && typeof node === 'object' ? node[part] : undefined
  ), dict);
}

export function translate(language, key, vars) {
  const primary = dictionaries[language] || en;
  let value = lookup(primary, key);
  if (typeof value !== 'string') value = lookup(en, key);
  if (typeof value !== 'string') return key;
  if (!vars) return value;
  return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (
    vars[name] == null ? '' : String(vars[name])
  ));
}

export function translateError(language, message) {
  if (!message) return '';
  const dict = dictionaries[language] || en;
  return dict.errors?.[message] || en.errors?.[message] || message;
}

function readStoredLanguage() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'es' ? 'es' : 'en';
  } catch (error) {
    return 'en';
  }
}

export function LanguageProvider({ children }) {
  const carrierSite = getSite() === 'carrier';
  const [language, setLanguage] = useState(() => (carrierSite ? readStoredLanguage() : 'en'));

  useEffect(() => {
    if (!carrierSite) return undefined;
    document.documentElement.lang = language;
    try {
      window.localStorage.setItem(STORAGE_KEY, language);
    } catch (error) {
      // Ignore storage failures; the choice still applies for this visit.
    }
    return undefined;
  }, [carrierSite, language]);

  const value = useMemo(() => ({
    language: carrierSite ? language : 'en',
    setLanguage: (next) => {
      if (!carrierSite) return;
      setLanguage(next === 'es' ? 'es' : 'en');
    },
    toggleLanguage: () => {
      if (!carrierSite) return;
      setLanguage((current) => (current === 'es' ? 'en' : 'es'));
    },
    t: (key, vars) => translate(carrierSite ? language : 'en', key, vars),
    tError: (message) => translateError(carrierSite ? language : 'en', message)
  }), [carrierSite, language]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useI18n() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useI18n must be used within LanguageProvider');
  }
  return context;
}
