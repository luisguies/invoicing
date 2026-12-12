const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const { User, Carrier } = require('../db/database');
const { hashPassword } = require('../services/passwordService');

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function normalizeUsername(value) {
  return (value || '').toString().trim().toLowerCase();
}

function normalizeDisplayName(value) {
  return (value || '').toString().trim().slice(0, 80);
}

function validatePassword(password) {
  const value = password == null ? '' : String(password);
  if (value.length < 8 || value.length > 200) {
    return 'Password must be 8 to 200 characters';
  }
  return null;
}

function toPublicUser(user) {
  const carrier = user.carrier_id && typeof user.carrier_id === 'object' ? user.carrier_id : null;
  return {
    _id: user._id,
    username: user.username,
    display_name: user.display_name || '',
    role: user.role || 'carrier',
    carrier_id: carrier ? carrier._id : user.carrier_id,
    carrier_name: carrier ? carrier.name : undefined,
    active: user.active !== false,
    created_at: user.created_at,
    updated_at: user.updated_at
  };
}

router.get('/', async (req, res) => {
  try {
    const filter = { role: 'carrier' };
    if (req.query.carrier_id) {
      if (!mongoose.Types.ObjectId.isValid(req.query.carrier_id)) {
        return res.status(400).json({ error: 'Invalid carrier id' });
      }
      filter.carrier_id = req.query.carrier_id;
    }
    const users = await User.find(filter)
      .select('-password_hash')
      .populate('carrier_id', 'name')
      .sort({ username: 1 });
    res.json(users.map(toPublicUser));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const username = normalizeUsername(req.body.username);
    const password = req.body.password == null ? '' : String(req.body.password);
    const displayName = normalizeDisplayName(req.body.display_name);
    const carrierId = req.body.carrier_id;

    if (!USERNAME_PATTERN.test(username)) {
      return res.status(400).json({
        error: 'Username must be 3–32 characters and use letters, numbers, dots, underscores, or hyphens'
      });
    }
    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    if (!carrierId || !mongoose.Types.ObjectId.isValid(carrierId)) {
      return res.status(400).json({ error: 'A carrier is required' });
    }

    const carrier = await Carrier.findById(carrierId).select('_id name');
    if (!carrier) return res.status(404).json({ error: 'Carrier not found' });

    const user = new User({
      username,
      password_hash: await hashPassword(password),
      role: 'carrier',
      carrier_id: carrier._id,
      display_name: displayName,
      active: true
    });
    await user.save();
    user.carrier_id = carrier;
    res.status(201).json(toPublicUser(user));
  } catch (error) {
    if (error.code === 11000) {
      res.status(400).json({ error: 'Username is already in use' });
    } else {
      res.status(500).json({ error: error.message });
    }
  }
});

router.patch('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user id' });
    }
    const user = await User.findById(req.params.id).select('+password_hash');
    if (!user || user.role !== 'carrier') {
      return res.status(404).json({ error: 'User not found' });
    }

    const { username, password, display_name, active } = req.body;
    if (
      username === undefined &&
      password === undefined &&
      display_name === undefined &&
      active === undefined
    ) {
      return res.status(400).json({ error: 'No changes provided' });
    }

    if (username !== undefined) {
      const nextUsername = normalizeUsername(username);
      if (!USERNAME_PATTERN.test(nextUsername)) {
        return res.status(400).json({
          error: 'Username must be 3–32 characters and use letters, numbers, dots, underscores, or hyphens'
        });
      }
      user.username = nextUsername;
    }
    if (password !== undefined) {
      const passwordError = validatePassword(password);
      if (passwordError) return res.status(400).json({ error: passwordError });
      user.password_hash = await hashPassword(password);
    }
    if (display_name !== undefined) user.display_name = normalizeDisplayName(display_name);
    if (active !== undefined) user.active = active === true || active === 'true';

    await user.save();
    const updated = await User.findById(user._id).populate('carrier_id', 'name');
    res.json(toPublicUser(updated));
  } catch (error) {
    if (error.code === 11000) {
      res.status(400).json({ error: 'Username is already in use' });
    } else {
      res.status(500).json({ error: error.message });
    }
  }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user id' });
    }
    const user = await User.findOneAndDelete({ _id: req.params.id, role: 'carrier' });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
