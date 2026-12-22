import React, { useState, useEffect } from 'react';
import CarrierManager from '../components/CarrierManager';
import DriverManager from '../components/DriverManager';
import DispatcherManager from '../components/DispatcherManager';
import { getSettings, updateSettings } from '../services/api';
import './SettingsPage.css';

const SettingsPage = () => {
  const [activeTab, setActiveTab] = useState('general');
  const [settings, setSettings] = useState({
    defaultRate: 5.0,
    billTo: {
      name: '',
      cityStateZip: '',
      phone: ''
    },
    hideInvoicedLoads: false,
    driverLocationApiKey: ''
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showLocationKey, setShowLocationKey] = useState(false);
  const [copiedLocationKey, setCopiedLocationKey] = useState(false);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const data = await getSettings();
      setSettings({
        defaultRate: data.defaultRate || 5.0,
        billTo: data.billTo || {
          name: '',
          cityStateZip: '',
          phone: ''
        },
        hideInvoicedLoads: data.hideInvoicedLoads !== undefined ? data.hideInvoicedLoads : false,
        driverLocationApiKey: data.driverLocationApiKey || ''
      });
    } catch (error) {
      console.error('Failed to load settings:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      const saved = await updateSettings(settings);
      setSettings((current) => ({
        ...current,
        driverLocationApiKey: saved.driverLocationApiKey || current.driverLocationApiKey
      }));
      alert('Settings saved successfully!');
    } catch (error) {
      alert('Failed to save settings: ' + (error.response?.data?.error || error.message));
    } finally {
      setSaving(false);
    }
  };

  const generateLocationKey = () => {
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    const nextKey = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    setSettings((current) => ({ ...current, driverLocationApiKey: nextKey }));
    setShowLocationKey(true);
    setCopiedLocationKey(false);
  };

  const copyLocationKey = async () => {
    const key = (settings.driverLocationApiKey || '').trim();
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
      setCopiedLocationKey(true);
    } catch (error) {
      alert('Could not copy the session key');
    }
  };

  if (loading) {
    return <div className="loading">Loading settings...</div>;
  }

  return (
    <div className="settings-page">
      <h2>Settings</h2>
      
      <div className="settings-tabs">
        <button
          className={activeTab === 'general' ? 'active' : ''}
          onClick={() => setActiveTab('general')}
        >
          General
        </button>
        <button
          className={activeTab === 'carriers' ? 'active' : ''}
          onClick={() => setActiveTab('carriers')}
        >
          Carriers
        </button>
        <button
          className={activeTab === 'drivers' ? 'active' : ''}
          onClick={() => setActiveTab('drivers')}
        >
          Drivers
        </button>
        <button
          className={activeTab === 'dispatchers' ? 'active' : ''}
          onClick={() => setActiveTab('dispatchers')}
        >
          Dispatchers
        </button>
      </div>

      <div className="settings-content">
        {activeTab === 'general' && (
          <div className="general-settings">
            <h3>General Settings</h3>
            
            <div className="settings-form">
              <div className="form-group">
                <label>Default Rate (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={settings.defaultRate}
                  onChange={(e) => setSettings({
                    ...settings,
                    defaultRate: parseFloat(e.target.value) || 0
                  })}
                  placeholder="5.0"
                />
                <small>Default commission rate used for invoice generation</small>
              </div>

              <div className="form-group">
                <label>
                  <input
                    type="checkbox"
                    checked={settings.hideInvoicedLoads}
                    onChange={(e) => setSettings({
                      ...settings,
                      hideInvoicedLoads: e.target.checked
                    })}
                  />
                  Hide invoiced loads
                </label>
                <small>When enabled, invoiced loads will be hidden from the main loads list</small>
              </div>

              <div className="form-section">
                <h4>Driver Location API</h4>
                <div className="form-group">
                  <label>Session key</label>
                  <div className="key-row">
                    <input
                      type={showLocationKey ? 'text' : 'password'}
                      value={settings.driverLocationApiKey}
                      onChange={(e) => {
                        setSettings({
                          ...settings,
                          driverLocationApiKey: e.target.value
                        });
                        setCopiedLocationKey(false);
                      }}
                      placeholder="Session key"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => setShowLocationKey((visible) => !visible)}
                    >
                      {showLocationKey ? 'Hide' : 'Show'}
                    </button>
                    <button type="button" className="secondary-btn" onClick={copyLocationKey}>
                      {copiedLocationKey ? 'Copied' : 'Copy'}
                    </button>
                    <button type="button" className="secondary-btn" onClick={generateLocationKey}>
                      Generate new key
                    </button>
                  </div>
                  <small>
                    Callers retrieve each active driver&apos;s latest assigned delivery city, state, and date from
                    GET /api/driver-locations. Send this key as Authorization: Bearer &lt;key&gt; or X-Api-Key.
                    Save after changing the key.
                  </small>
                </div>
              </div>

              <div className="form-section">
                <h4>Bill To Information</h4>
                <div className="form-group">
                  <label>Name</label>
                  <input
                    type="text"
                    value={settings.billTo.name}
                    onChange={(e) => setSettings({
                      ...settings,
                      billTo: { ...settings.billTo, name: e.target.value }
                    })}
                    placeholder="Company Name"
                  />
                </div>
                <div className="form-group">
                  <label>City, State ZIP</label>
                  <input
                    type="text"
                    value={settings.billTo.cityStateZip}
                    onChange={(e) => setSettings({
                      ...settings,
                      billTo: { ...settings.billTo, cityStateZip: e.target.value }
                    })}
                    placeholder="City, State ZIP"
                  />
                </div>
                <div className="form-group">
                  <label>Phone</label>
                  <input
                    type="text"
                    value={settings.billTo.phone}
                    onChange={(e) => setSettings({
                      ...settings,
                      billTo: { ...settings.billTo, phone: e.target.value }
                    })}
                    placeholder="Phone Number"
                  />
                </div>
              </div>

              <div className="form-actions">
                <button onClick={handleSaveSettings} disabled={saving} className="save-btn">
                  {saving ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </div>
          </div>
        )}
        {activeTab === 'carriers' && <CarrierManager />}
        {activeTab === 'drivers' && <DriverManager />}
        {activeTab === 'dispatchers' && <DispatcherManager />}
      </div>
    </div>
  );
};

export default SettingsPage;

