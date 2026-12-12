const express = require('express');
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const router = express.Router();
const { requireAgent } = require('../middleware/agentAuth');
const { Carrier, Driver, Load } = require('../db/database');
const { resolveCarrier } = require('../services/carrierResolutionService');
const { findOrCreateDriver } = require('../services/carrierDriverService');
const { applyTonuLocationRules } = require('../services/loadPayService');
const { computeInvoiceWeekFields } = require('../services/invoiceWeekService');
const { persistNewLoad, populateLoad } = require('../services/loadCreateService');
const { pdfUpload, officeStyleUpload, ingestRateConfirmationPdf } = require('./upload');

router.use(requireAgent);

function asBool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function cleanText(value) {
  return String(value ?? '').trim();
}

function utcDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (year < 2000 || year > 2100) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed;
}

function parseAgentDate(value) {
  const text = cleanText(value);
  if (!text) return null;
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return utcDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return utcDate(Number(us[3]), Number(us[1]), Number(us[2]));
  return null;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function exactNameRegex(value) {
  return new RegExp(`^${escapeRegex(cleanText(value))}$`, 'i');
}

function refId(value) {
  if (!value) return null;
  if (value._id) return String(value._id);
  return String(value);
}

function summarizeLoad(load) {
  if (!load) return null;
  const carrier = load.carrier_id && load.carrier_id.name ? load.carrier_id : null;
  const driver = load.driver_id && load.driver_id.name ? load.driver_id : null;
  return {
    id: String(load._id),
    load_number: load.load_number,
    carrier_pay: load.carrier_pay,
    detention_rate: load.detention_rate || 0,
    tonu: load.tonu === true,
    pickup_date: load.pickup_date,
    delivery_date: load.delivery_date,
    pickup_city: load.pickup_city || '',
    pickup_state: load.pickup_state || '',
    delivery_city: load.delivery_city || '',
    delivery_state: load.delivery_state || '',
    carrier: carrier ? { id: refId(carrier), name: carrier.name } : null,
    driver: driver ? { id: refId(driver), name: driver.name } : null,
    needs_review: load.needs_review === true,
    review_reason: load.review_reason || null,
    pdf_filename: load.pdf_filename || null,
    has_rate_confirmation: Boolean(cleanText(load.rate_confirmation_path)),
    cancelled: load.cancelled === true,
    confirmed: load.confirmed === true,
    invoiced: load.invoiced === true,
    duplicate_conflict: load.duplicate_conflict === true,
    invoice_week_id: load.invoice_week_id || null
  };
}

function removeUploadedFile(file) {
  if (file && file.path && fs.existsSync(file.path)) {
    fs.unlink(file.path, () => {});
  }
}

const MAX_OFFICE_UPLOADS = 40;

function uploadErrorMessage(error) {
  if (error && error.code === 'LIMIT_FILE_SIZE') return 'PDF must be 10MB or smaller';
  if (error && error.code === 'LIMIT_FILE_COUNT') return `Upload at most ${MAX_OFFICE_UPLOADS} PDFs at a time`;
  if (error && error.code === 'LIMIT_UNEXPECTED_FILE') return 'Send PDFs in the file field';
  return (error && error.message) || 'Failed to upload PDF';
}

function acceptPdf(req, res, next) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) return next();
  pdfUpload.single('file')(req, res, (error) => {
    if (!error) return next();
    return res.status(400).json({ ok: false, error: uploadErrorMessage(error) });
  });
}

async function findActiveDuplicate(carrierId, loadNumber) {
  const normalized = cleanText(loadNumber);
  if (!carrierId || !normalized) return null;
  return Load.findOne({
    cancelled: false,
    carrier_id: carrierId,
    load_number: { $regex: exactNameRegex(normalized) }
  })
    .populate('carrier_id', 'name aliases')
    .populate('driver_id', 'name aliases');
}

router.get('/', (req, res) => {
  res.json({
    ok: true,
    service: 'invoicing-agent',
    endpoints: [
      { method: 'GET', path: '/api/agent/carriers', purpose: 'List carriers the agent can assign' },
      { method: 'GET', path: '/api/agent/carriers/:id/drivers', purpose: 'List drivers for a carrier' },
      { method: 'GET', path: '/api/agent/loads', purpose: 'Find an existing load by carrier and load number' },
      { method: 'POST', path: '/api/agent/loads', purpose: 'Create a load from fields, with an optional PDF attached as the rate confirmation' },
      { method: 'POST', path: '/api/agent/upload', purpose: 'Upload one or more rate confirmation PDFs the same way as the office Upload page' }
    ]
  });
});

router.get('/carriers', async (req, res) => {
  try {
    const carriers = await Carrier.find().select('name aliases').sort({ name: 1 });
    res.json({
      ok: true,
      carriers: carriers.map((carrier) => ({
        id: String(carrier._id),
        name: carrier.name,
        aliases: carrier.aliases || []
      }))
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

router.get('/carriers/:id/drivers', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ ok: false, error: 'Invalid carrier id' });
    }
    const carrier = await Carrier.findById(req.params.id).select('name');
    if (!carrier) return res.status(404).json({ ok: false, error: 'Carrier not found' });

    const query = { carrier_id: carrier._id };
    if (!asBool(req.query.include_inactive)) query.active = { $ne: false };
    const drivers = await Driver.find(query).select('name aliases active').sort({ name: 1 });
    res.json({
      ok: true,
      carrier: { id: String(carrier._id), name: carrier.name },
      drivers: drivers.map((driver) => ({
        id: String(driver._id),
        name: driver.name,
        aliases: driver.aliases || [],
        active: driver.active !== false
      }))
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

router.get('/loads', async (req, res) => {
  try {
    const loadNumber = cleanText(req.query.load_number);
    if (!loadNumber) return res.status(400).json({ ok: false, error: 'load_number is required' });

    const query = {
      load_number: { $regex: exactNameRegex(loadNumber) }
    };
    if (req.query.carrier_id) {
      if (!mongoose.Types.ObjectId.isValid(req.query.carrier_id)) {
        return res.status(400).json({ ok: false, error: 'Invalid carrier id' });
      }
      query.carrier_id = req.query.carrier_id;
    }
    if (!asBool(req.query.include_cancelled)) query.cancelled = false;

    const loads = await Load.find(query)
      .select('load_number carrier_pay detention_rate tonu pickup_date delivery_date pickup_city pickup_state delivery_city delivery_state carrier_id driver_id needs_review review_reason pdf_filename rate_confirmation_path cancelled confirmed invoiced duplicate_conflict invoice_week_id')
      .populate('carrier_id', 'name')
      .populate('driver_id', 'name')
      .sort({ created_at: -1 })
      .limit(20);

    res.json({ ok: true, loads: loads.map(summarizeLoad) });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

function uploadedOfficeFiles(req) {
  const groups = req.files || {};
  return [...(groups.file || []), ...(groups.files || [])];
}

async function handleOfficeStyleUpload(req, res) {
  const files = uploadedOfficeFiles(req);
  if (files.length === 0) {
    return res.status(400).json({ ok: false, error: 'No file uploaded' });
  }

  const results = [];
  for (const file of files) {
    try {
      const result = await ingestRateConfirmationPdf(file);
      if (result.status !== 201) {
        results.push({
          file: file.originalname,
          ok: false,
          status: result.status,
          error: result.body.error,
          extracted: result.body.extracted
        });
      } else {
        results.push({
          file: file.originalname,
          ok: true,
          status: 201,
          created: true,
          load: summarizeLoad(result.body.load)
        });
      }
    } catch (error) {
      console.error('Agent PDF upload failed:', error);
      results.push({
        file: file.originalname,
        ok: false,
        status: 500,
        error: error.message
      });
    }
  }

  if (results.length === 1) {
    const only = results[0];
    if (!only.ok) {
      return res.status(only.status || 400).json({
        ok: false,
        error: only.error,
        extracted: only.extracted,
        file: only.file
      });
    }
    return res.status(201).json({
      ok: true,
      created: true,
      duplicate: false,
      warnings: [],
      file: only.file,
      load: only.load
    });
  }

  const created = results.filter((item) => item.ok).length;
  return res.status(created > 0 ? 201 : 400).json({
    ok: created > 0,
    created,
    failed: results.length - created,
    results: results.map(({ status, ...item }) => item)
  });
}

function officeStyleUploadRoute(req, res) {
  officeStyleUpload.fields([
    { name: 'file', maxCount: MAX_OFFICE_UPLOADS },
    { name: 'files', maxCount: MAX_OFFICE_UPLOADS }
  ])(req, res, (error) => {
    if (error) return res.status(400).json({ ok: false, error: uploadErrorMessage(error) });
    return handleOfficeStyleUpload(req, res);
  });
}

router.post('/upload', officeStyleUploadRoute);
router.post('/loads/upload', officeStyleUploadRoute);

router.post('/loads', acceptPdf, async (req, res) => {
  const warnings = [];
  let persisted = false;
  try {
    const body = req.body || {};
    const loadNumber = cleanText(body.load_number);
    const pickupDate = parseAgentDate(body.pickup_date);
    const deliveryDate = parseAgentDate(body.delivery_date);
    const tonu = asBool(body.tonu);
    const pay = Number(body.carrier_pay);
    const detention = body.detention_rate === undefined || body.detention_rate === ''
      ? 0
      : Number(body.detention_rate);

    const errors = [];
    if (!loadNumber) errors.push('load_number is required');
    if (!Number.isFinite(pay)) errors.push('carrier_pay must be a number');
    if (!Number.isFinite(detention) || detention < 0) errors.push('detention_rate must be 0 or a positive number');
    if (!pickupDate) errors.push('pickup_date must be YYYY-MM-DD');
    if (!deliveryDate) errors.push('delivery_date must be YYYY-MM-DD');
    if (pickupDate && deliveryDate && pickupDate.getTime() > deliveryDate.getTime()) {
      errors.push('pickup_date must be on or before delivery_date');
    }

    let pickupCity = cleanText(body.pickup_city);
    let pickupState = cleanText(body.pickup_state).toUpperCase();
    let deliveryCity = cleanText(body.delivery_city);
    let deliveryState = cleanText(body.delivery_state).toUpperCase();
    if (!tonu) {
      if (!pickupCity) errors.push('pickup_city is required');
      if (!pickupState) errors.push('pickup_state is required');
      if (!deliveryCity) errors.push('delivery_city is required');
      if (!deliveryState) errors.push('delivery_state is required');
    }
    if (pickupState && pickupState.length !== 2) errors.push('pickup_state must be a 2-letter code');
    if (deliveryState && deliveryState.length !== 2) errors.push('delivery_state must be a 2-letter code');
    if (errors.length > 0) {
      removeUploadedFile(req.file);
      return res.status(400).json({ ok: false, error: errors.join('. ') });
    }

    let carrierId = null;
    let carrierSource = 'manual';
    let carrierRaw = null;
    let needsReview = false;
    let reviewReason = null;
    const requestedCarrierId = cleanText(body.carrier_id);
    const carrierName = cleanText(body.carrier_name);

    if (requestedCarrierId) {
      if (!mongoose.Types.ObjectId.isValid(requestedCarrierId)) {
        removeUploadedFile(req.file);
        return res.status(400).json({ ok: false, error: 'Invalid carrier id' });
      }
      const carrier = await Carrier.findById(requestedCarrierId).select('name');
      if (!carrier) {
        removeUploadedFile(req.file);
        return res.status(404).json({ ok: false, error: 'Carrier not found' });
      }
      carrierId = carrier._id;
    } else if (carrierName) {
      const resolved = await resolveCarrier(carrierName);
      if (resolved) {
        carrierId = resolved.carrier_id;
        carrierSource = resolved.source === 'alias' ? 'alias' : 'manual';
      } else if (asBool(body.allow_unmatched_carrier)) {
        carrierRaw = carrierName;
        needsReview = true;
        reviewReason = 'carrier_unconfirmed';
        warnings.push(`Carrier "${carrierName}" was not recognized. The load was saved for review.`);
      } else {
        removeUploadedFile(req.file);
        return res.status(422).json({
          ok: false,
          error: `Carrier "${carrierName}" was not recognized`,
          hint: 'Use GET /api/agent/carriers, or send allow_unmatched_carrier=true to save the load for review.'
        });
      }
    }

    let driverId = null;
    const requestedDriverId = cleanText(body.driver_id);
    const driverName = cleanText(body.driver_name);
    if (requestedDriverId) {
      if (!mongoose.Types.ObjectId.isValid(requestedDriverId)) {
        removeUploadedFile(req.file);
        return res.status(400).json({ ok: false, error: 'Invalid driver id' });
      }
      const driver = await Driver.findById(requestedDriverId).select('name carrier_id');
      if (!driver) {
        removeUploadedFile(req.file);
        return res.status(404).json({ ok: false, error: 'Driver not found' });
      }
      if (carrierId && String(driver.carrier_id) !== String(carrierId)) {
        removeUploadedFile(req.file);
        return res.status(400).json({ ok: false, error: 'Driver does not belong to the selected carrier' });
      }
      if (!carrierId) carrierId = driver.carrier_id;
      driverId = driver._id;
    } else if (driverName) {
      if (!carrierId) {
        warnings.push(`Driver "${driverName}" was not assigned because the load has no carrier.`);
      } else {
        const existingDriver = await Driver.findOne({
          carrier_id: carrierId,
          $or: [{ name: exactNameRegex(driverName) }, { aliases: exactNameRegex(driverName) }]
        }).select('_id');
        if (existingDriver) {
          driverId = existingDriver._id;
        } else if (asBool(body.create_driver)) {
          const createdDriver = await findOrCreateDriver(driverName, carrierId);
          if (createdDriver) driverId = createdDriver._id;
        } else {
          warnings.push(`Driver "${driverName}" was not found for this carrier and was left unassigned.`);
        }
      }
    }

    if (!asBool(body.allow_duplicate)) {
      const existing = await findActiveDuplicate(carrierId, loadNumber);
      if (existing) {
        let rateConfirmationAttached = false;
        if (req.file) {
          if (!cleanText(existing.rate_confirmation_path)) {
            const storedName = path.basename(req.file.filename || req.file.path);
            existing.rate_confirmation_path = `uploads/${storedName}`;
            const originalName = path.basename(req.file.originalname || '').replace(/[\\/]/g, '').trim();
            if (originalName) existing.pdf_filename = originalName;
            await existing.save();
            persisted = true;
            rateConfirmationAttached = true;
          } else {
            removeUploadedFile(req.file);
          }
        }
        const populated = await populateLoad(existing._id);
        return res.json({
          ok: true,
          created: false,
          duplicate: true,
          rate_confirmation_attached: rateConfirmationAttached,
          warnings,
          load: summarizeLoad(populated || existing)
        });
      }
    }

    const location = applyTonuLocationRules({
      tonu,
      pickup_city: pickupCity,
      pickup_state: pickupState,
      delivery_city: deliveryCity,
      delivery_state: deliveryState
    });
    const invoiceFields = computeInvoiceWeekFields(pickupDate, deliveryDate);

    let pdfFilename = cleanText(body.pdf_filename) || 'agent-entry.pdf';
    let rateConfirmationPath = null;
    if (req.file) {
      const storedName = path.basename(req.file.filename || req.file.path);
      rateConfirmationPath = `uploads/${storedName}`;
      const originalName = path.basename(req.file.originalname || '').replace(/[\\/]/g, '').trim();
      if (!cleanText(body.pdf_filename) && originalName) pdfFilename = originalName;
    }

    const load = await persistNewLoad({
      carrier_id: carrierId,
      carrier_raw_extracted: carrierRaw,
      carrier_source: carrierSource,
      needs_review: needsReview,
      review_reason: reviewReason,
      driver_id: driverId,
      load_number: loadNumber,
      carrier_pay: pay,
      tonu,
      detention_rate: detention,
      pickup_date: pickupDate,
      delivery_date: deliveryDate,
      invoice_monday: invoiceFields ? invoiceFields.invoiceMonday : null,
      invoice_week_id: invoiceFields ? invoiceFields.invoiceWeekId : null,
      pickup_city: location.pickup_city,
      pickup_state: location.pickup_state,
      delivery_city: location.delivery_city,
      delivery_state: location.delivery_state,
      pdf_filename: pdfFilename,
      rate_confirmation_path: rateConfirmationPath,
      cancelled: asBool(body.cancelled),
      confirmed: asBool(body.confirmed)
    });
    persisted = true;

    return res.status(201).json({
      ok: true,
      created: true,
      duplicate: false,
      warnings,
      load: summarizeLoad(load)
    });
  } catch (error) {
    if (!persisted) removeUploadedFile(req.file);
    console.error('Agent load create failed:', error);
    return res.status(500).json({ ok: false, error: error.message });
  }
});

module.exports = router;
