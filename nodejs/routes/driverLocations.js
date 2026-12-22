const express = require('express');
const router = express.Router();
const { requireDriverLocationKey } = require('../middleware/driverLocationAuth');
const { listActiveDriverDeliveryLocations } = require('../services/driverLocationService');

router.use(requireDriverLocationKey);

router.get('/', async (req, res) => {
  try {
    const drivers = await listActiveDriverDeliveryLocations();
    res.json({ ok: true, drivers });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

module.exports = router;
