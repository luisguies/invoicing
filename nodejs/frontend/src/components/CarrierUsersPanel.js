import React, { useCallback, useEffect, useState } from 'react';
import { createCarrierUser, deleteCarrierUser, getCarrierUsers, updateCarrierUser } from '../services/api';

const EMPTY_FORM = { username: '', display_name: '', password: '' };

const CarrierUsersPanel = ({ carrierId, carrierName }) => {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [resetId, setResetId] = useState(null);
  const [resetPassword, setResetPassword] = useState('');

  const loadUsers = useCallback(async (options = {}) => {
    if (!options.quiet) setLoading(true);
    setError('');
    try {
      const data = await getCarrierUsers(carrierId);
      setUsers(data);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to load users');
    } finally {
      if (!options.quiet) setLoading(false);
    }
  }, [carrierId]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleCreate = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await createCarrierUser({
        username: form.username,
        display_name: form.display_name,
        password: form.password,
        carrier_id: carrierId
      });
      setForm(EMPTY_FORM);
      await loadUsers({ quiet: true });
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (user) => {
    setError('');
    try {
      await updateCarrierUser(user._id, { active: !user.active });
      await loadUsers({ quiet: true });
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to update user');
    }
  };

  const handleResetPassword = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await updateCarrierUser(resetId, { password: resetPassword });
      setResetId(null);
      setResetPassword('');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to reset password');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (user) => {
    if (!window.confirm(`Delete portal user ${user.username}? They will no longer be able to sign in.`)) {
      return;
    }
    setError('');
    try {
      await deleteCarrierUser(user._id);
      if (resetId === user._id) {
        setResetId(null);
        setResetPassword('');
      }
      await loadUsers({ quiet: true });
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to delete user');
    }
  };

  return (
    <div className="carrier-users-panel">
      <h4>Portal users for {carrierName}</h4>
      <p className="form-section-hint">
        These people sign in with a username and password and can view this company’s invoices, payments, loads, and rate confirmations.
      </p>

      <form onSubmit={handleCreate} className="carrier-user-create">
        <input
          type="text"
          value={form.username}
          onChange={(event) => setForm({ ...form, username: event.target.value })}
          placeholder="Username"
          autoComplete="off"
          required
        />
        <input
          type="text"
          value={form.display_name}
          onChange={(event) => setForm({ ...form, display_name: event.target.value })}
          placeholder="Display name"
          autoComplete="off"
        />
        <input
          type="password"
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          placeholder="Password"
          autoComplete="new-password"
          minLength={8}
          required
        />
        <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Add user'}</button>
      </form>

      {error && <div className="carrier-users-error">{error}</div>}

      {loading ? (
        <p className="form-section-hint">Loading users...</p>
      ) : users.length === 0 ? (
        <p className="form-section-hint">No portal users yet.</p>
      ) : (
        <ul className="carrier-users-list">
          {users.map((user) => (
            <li key={user._id} className={user.active ? '' : 'inactive'}>
              <div className="carrier-user-identity">
                <strong>{user.username}</strong>
                {user.display_name ? <span>{user.display_name}</span> : null}
                <span className={`user-status ${user.active ? 'active' : 'disabled'}`}>
                  {user.active ? 'Active' : 'Disabled'}
                </span>
              </div>
              {resetId === user._id ? (
                <form onSubmit={handleResetPassword} className="carrier-user-reset">
                  <input
                    type="password"
                    value={resetPassword}
                    onChange={(event) => setResetPassword(event.target.value)}
                    placeholder="New password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                  <button type="submit" disabled={saving}>Save</button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetId(null);
                      setResetPassword('');
                    }}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="carrier-user-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setResetId(user._id);
                      setResetPassword('');
                    }}
                  >
                    Reset password
                  </button>
                  <button type="button" onClick={() => handleToggleActive(user)}>
                    {user.active ? 'Disable' : 'Enable'}
                  </button>
                  <button type="button" className="delete-btn" onClick={() => handleDelete(user)}>
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default CarrierUsersPanel;
