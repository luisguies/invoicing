const express = require('express');
const router = express.Router();
const { User, Carrier } = require('../db/database');
const { verifyPassword } = require('../services/passwordService');

const DUMMY_PASSWORD_HASH = `scrypt$${ '00'.repeat(16) }$${ '11'.repeat(64) }`;

function startSession(req, data) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      Object.assign(req.session, data);
      req.session.cookie.secure = req.secure === true;
      resolve();
    });
  });
}

router.post('/login', async (req, res) => {
  try {
    const username = (req.body.username || '').toString().trim().toLowerCase();
    const password = req.body.password == null ? '' : String(req.body.password);

    if (username) {
      if (req.site !== 'carrier') {
        return res.status(403).json({ error: 'Carrier accounts sign in at carriers.spotrans.com' });
      }
      const user = await User.findOne({ username, role: 'carrier' }).select('+password_hash');
      if (!user || !user.active) {
        await verifyPassword(password, DUMMY_PASSWORD_HASH);
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      const passwordOk = await verifyPassword(password, user.password_hash);
      if (!passwordOk) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }

      const carrier = await Carrier.findById(user.carrier_id).select('name');
      if (!carrier) {
        return res.status(403).json({ error: 'This account is not linked to a carrier' });
      }

      await startSession(req, {
        authenticated: true,
        role: 'carrier',
        userId: user._id.toString(),
        carrierId: carrier._id.toString(),
        username: user.username,
        displayName: user.display_name || user.username
      });

      return res.json({
        success: true,
        authenticated: true,
        role: 'carrier',
        username: user.username,
        displayName: user.display_name || user.username,
        carrierId: carrier._id,
        carrierName: carrier.name
      });
    }

    if (req.site === 'carrier') {
      return res.status(400).json({ error: 'Username is required' });
    }

    const correctPassword = process.env.LOGIN_PASSWORD;
    if (!correctPassword) {
      return res.status(500).json({ error: 'Login password not configured. Please set LOGIN_PASSWORD in .env file.' });
    }
    if (password !== correctPassword) {
      return res.status(401).json({ error: 'Invalid password' });
    }

    await startSession(req, {
      authenticated: true,
      role: 'staff'
    });
    return res.json({
      success: true,
      authenticated: true,
      role: 'staff',
      message: 'Login successful'
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ error: 'Failed to logout' });
    }
    res.json({ success: true, message: 'Logged out successfully' });
  });
});

router.get('/check', async (req, res) => {
  try {
    if (!req.session || !req.session.authenticated) {
      return res.json({ authenticated: false });
    }

    if (req.site === 'carrier' && req.session.role !== 'carrier') {
      return res.json({ authenticated: false });
    }
    if (req.site !== 'carrier' && req.session.role === 'carrier') {
      return res.json({ authenticated: false });
    }

    if (req.session.role === 'carrier') {
      const user = await User.findById(req.session.userId).select('username display_name active carrier_id');
      if (!user || !user.active) {
        return res.json({ authenticated: false });
      }
      const carrier = await Carrier.findById(user.carrier_id).select('name');
      if (!carrier) return res.json({ authenticated: false });
      req.session.carrierId = carrier._id.toString();
      return res.json({
        authenticated: true,
        role: 'carrier',
        username: user.username,
        displayName: user.display_name || user.username,
        carrierId: carrier._id,
        carrierName: carrier.name
      });
    }

    return res.json({ authenticated: true, role: 'staff' });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

module.exports = router;
