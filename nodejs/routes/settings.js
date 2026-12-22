const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { Settings } = require('../db/database');

const MIN_DRIVER_LOCATION_KEY_LENGTH = 16;

function generateDriverLocationApiKey() {
  return crypto.randomBytes(32).toString('hex');
}

function defaultSettings() {
  return {
    defaultRate: 5.0,
    billTo: {
      name: '',
      cityStateZip: '',
      phone: ''
    },
    hideInvoicedLoads: false,
    driverLocationApiKey: generateDriverLocationApiKey()
  };
}

async function getOrCreateSettings() {
  let settings = await Settings.findOne();

  if (!settings) {
    settings = new Settings(defaultSettings());
    await settings.save();
    return settings;
  }

  if (!String(settings.driverLocationApiKey || '').trim()) {
    settings.driverLocationApiKey = generateDriverLocationApiKey();
    await settings.save();
  }

  return settings;
}

// Get settings (or create default if none exists)
router.get('/', async (req, res) => {
  try {
    const settings = await getOrCreateSettings();
    res.json(settings);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update settings
router.put('/', async (req, res) => {
  try {
    const { defaultRate, billTo, hideInvoicedLoads, driverLocationApiKey } = req.body;

    let settings = await Settings.findOne();

    if (!settings) {
      settings = new Settings(defaultSettings());
    }

    if (defaultRate !== undefined) {
      settings.defaultRate = defaultRate;
    }
    if (billTo !== undefined) {
      settings.billTo = billTo;
    }
    if (hideInvoicedLoads !== undefined) {
      settings.hideInvoicedLoads = hideInvoicedLoads;
    }
    if (driverLocationApiKey !== undefined) {
      const nextKey = String(driverLocationApiKey || '').trim();
      if (nextKey.length < MIN_DRIVER_LOCATION_KEY_LENGTH) {
        return res.status(400).json({
          error: `Driver location session key must be at least ${MIN_DRIVER_LOCATION_KEY_LENGTH} characters`
        });
      }
      settings.driverLocationApiKey = nextKey;
    } else if (!String(settings.driverLocationApiKey || '').trim()) {
      settings.driverLocationApiKey = generateDriverLocationApiKey();
    }

    await settings.save();
    res.json(settings);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
