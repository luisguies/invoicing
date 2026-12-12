const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { processPDFBuffer } = require('../services/ocrService');
const { findOrCreateDriver } = require('../services/carrierDriverService');
const { resolveCarrier } = require('../services/carrierResolutionService');
const { checkAndUpdateConflicts } = require('../services/loadConflictService');
const { recalculateDriverConflictsForDriver, checkAndUpdateDriverConflictsForLoad } = require('../services/driverConflictService');
const { recalculateDuplicateConflictsForCarrierLoadNumber, checkAndUpdateDuplicateConflictsForLoad } = require('../services/duplicateLoadConflictService');
const { Load } = require('../db/database');
const { computeInvoiceWeekFields } = require('../services/invoiceWeekService');

function toUploadsRelativePath(filePath) {
  const filename = path.basename(filePath || '');
  return filename ? `uploads/${filename}` : null;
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

function cleanPlace(value) {
  const text = String(value ?? '').trim();
  if (!text || /^(not_found|none|null|n\/a|na|unknown)$/i.test(text)) return '';
  return text;
}

function parseOcrDate(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return utcDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());

  const text = String(value).trim();
  if (!text || /^(not_found|none|null|n\/a|na)$/i.test(text)) return null;

  const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return utcDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const us = text.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (us) {
    let year = Number(us[3]);
    if (us[3].length === 2) year += 2000;
    return utcDate(year, Number(us[1]), Number(us[2]));
  }

  const direct = new Date(text);
  if (Number.isNaN(direct.getTime())) return null;
  return utcDate(direct.getUTCFullYear(), direct.getUTCMonth() + 1, direct.getUTCDate());
}

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = '/app/uploads';
    // Ensure directory exists
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

function isPdfUpload(file) {
  const extension = path.extname(file.originalname || '').toLowerCase();
  return file.mimetype === 'application/pdf' || extension === '.pdf';
}

const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'), false);
    }
  },
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB limit
  }
});

const officeStyleUpload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (isPdfUpload(file)) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'), false);
    }
  },
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 40
  }
});

async function ingestRateConfirmationPdf(file) {
  if (!file) {
    return { status: 400, body: { error: 'No file uploaded' } };
  }

  const filePath = file.path;
  const filename = file.originalname;
  let saved = false;

  const discardFile = () => {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  };

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const ocrData = await processPDFBuffer(fileBuffer, filename);

    if (!ocrData) {
      discardFile();
      return { status: 400, body: { error: 'Could not extract data from PDF' } };
    }

    // Resolve carrier using whitelist and aliases
    const carrierRawExtracted = ocrData.carrier_name;
    const carrierResolution = carrierRawExtracted ? await resolveCarrier(carrierRawExtracted) : null;

    let carrier_id = null;
    let carrier_source = 'ocr';
    let needs_review = false;
    let review_reason = null;

    if (carrierResolution) {
      carrier_id = carrierResolution.carrier_id;
      carrier_source = carrierResolution.source;
    } else if (carrierRawExtracted) {
      // No match found - requires manual review
      needs_review = true;
      review_reason = 'carrier_unconfirmed';
    }

    if (ocrData.needs_review) {
      needs_review = true;
      if (!review_reason) {
        review_reason = 'dates_need_review';
      }
    }

    // Process driver (only if we have a carrier_id)
    let driver_id = null;
    if (carrier_id && ocrData.driver_name) {
      try {
        const driver = await findOrCreateDriver(ocrData.driver_name, carrier_id);
        if (driver) {
          driver_id = driver._id;
        }
      } catch (error) {
        console.error('Error processing driver:', error);
        // Continue without driver if processing fails
      }
    }

    // Parse dates
    const pickupDate = parseOcrDate(ocrData.pickup_date);
    const deliveryDate = parseOcrDate(ocrData.delivery_date);

    if (!pickupDate || !deliveryDate) {
      discardFile();
      return {
        status: 400,
        body: {
          error: 'Pickup and delivery dates are required',
          extracted: {
            pickup_date: ocrData.pickup_date || null,
            delivery_date: ocrData.delivery_date || null
          }
        }
      };
    }

    const invoiceFields = computeInvoiceWeekFields(pickupDate, deliveryDate);
    if (!invoiceFields) {
      discardFile();
      return { status: 400, body: { error: 'Invalid pickup_date or delivery_date' } };
    }

    const pickupCity = cleanPlace(ocrData.pickup_city);
    const pickupState = cleanPlace(ocrData.pickup_state).toUpperCase();
    const deliveryCity = cleanPlace(ocrData.delivery_city);
    const deliveryState = cleanPlace(ocrData.delivery_state).toUpperCase();
    if (!pickupCity || !pickupState || !deliveryCity || !deliveryState) {
      needs_review = true;
      if (!review_reason) review_reason = 'location_missing';
    }

    // Create load
    const load = new Load({
      carrier_id: carrier_id,
      carrier_raw_extracted: carrierRawExtracted || null,
      carrier_source: carrier_source,
      needs_review: needs_review,
      review_reason: review_reason,
      driver_id: driver_id,
      load_number: ocrData.load_number || `LOAD-${Date.now()}`,
      carrier_pay: parseFloat(ocrData.carrier_pay) || 0,
      pickup_date: pickupDate,
      delivery_date: deliveryDate,
      invoice_monday: invoiceFields.invoiceMonday,
      invoice_week_id: invoiceFields.invoiceWeekId,
      pickup_city: pickupCity,
      pickup_state: pickupState,
      delivery_city: deliveryCity,
      delivery_state: deliveryState,
      pdf_filename: filename,
      rate_confirmation_path: toUploadsRelativePath(filePath),
      cancelled: false,
      confirmed: false
    });

    await load.save();
    saved = true;

    // Check for date conflicts
    try {
      await checkAndUpdateConflicts(
        load._id,
        load.pickup_date,
        load.delivery_date,
        load.driver_id
      );
    } catch (conflictError) {
      console.error('Date conflict recalculation failed (upload):', conflictError);
    }

    // Driver conflicts (informational only)
    try {
      if (load.driver_id) {
        await recalculateDriverConflictsForDriver(load.driver_id);
      } else {
        await checkAndUpdateDriverConflictsForLoad(load._id, load.pickup_date, load.delivery_date, null);
      }
    } catch (e) {
      console.error('Driver conflict recalculation failed (upload):', e);
    }

    // Duplicate load number conflicts (informational only)
    try {
      if (load.carrier_id && load.load_number) {
        await recalculateDuplicateConflictsForCarrierLoadNumber(load.carrier_id, load.load_number);
      } else {
        await checkAndUpdateDuplicateConflictsForLoad(load._id, load.carrier_id, load.load_number);
      }
    } catch (e) {
      console.error('Duplicate conflict recalculation failed (upload):', e);
    }

    // Populate and return
    const populatedLoad = await Load.findById(load._id)
      .populate('carrier_id', 'name aliases')
      .populate('driver_id', 'name aliases')
      .populate('date_conflict_ids', 'load_number pickup_date delivery_date')
      .populate('driver_conflict_ids', 'load_number pickup_date delivery_date')
      .populate('duplicate_conflict_ids', 'load_number pickup_date delivery_date');

    return {
      status: 201,
      body: {
        success: true,
        load: populatedLoad,
        message: 'PDF processed and load created successfully'
      }
    };
  } catch (error) {
    if (!saved) discardFile();
    throw error;
  }
}

// Upload and process single PDF
router.post('/', upload.single('file'), async (req, res) => {
  try {
    const result = await ingestRateConfirmationPdf(req.file);
    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Upload error:', error);
    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

module.exports = router;
module.exports.pdfUpload = upload;
module.exports.officeStyleUpload = officeStyleUpload;
module.exports.ingestRateConfirmationPdf = ingestRateConfirmationPdf;

