const express = require('express');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const router = express.Router();
const { Carrier, Load, Invoice, PaymentSubmission } = require('../db/database');
const { getLoadTotalCarrierPay, toMoney } = require('../services/loadPayService');
const { uploadPaymentProof, removeProofFile } = require('../services/paymentProofFiles');

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function refId(value) {
  if (!value) return null;
  if (typeof value === 'object' && value._id) return value._id.toString();
  if (typeof value.toString === 'function') return value.toString();
  return null;
}

function carrierMatchNames(carrier) {
  const values = [carrier.name, carrier.billTo && carrier.billTo.name, ...(carrier.aliases || [])];
  const seen = new Set();
  const names = [];
  values.forEach((value) => {
    const name = (value || '').toString().trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    names.push(name);
  });
  return names;
}

function nameMatches(invoice, names) {
  const candidates = [invoice.carrier_name, invoice.billTo && invoice.billTo.name]
    .map((value) => (value || '').toString().trim().toLowerCase())
    .filter(Boolean);
  return candidates.some((candidate) => names.some((name) => name.toLowerCase() === candidate));
}

function invoiceBelongsToCarrier(invoice, carrierId, names) {
  const loads = Array.isArray(invoice.load_ids) ? invoice.load_ids : [];
  const carrierIds = loads.map((load) => refId(load && load.carrier_id)).filter(Boolean);
  if (carrierIds.length > 0) {
    return carrierIds.every((id) => id === carrierId);
  }
  return nameMatches(invoice, names);
}

function invoiceTotal(invoice) {
  if (typeof invoice.total === 'number') return toMoney(invoice.total);
  return toMoney(invoice.subtotal || 0);
}

function paidAmountOf(invoice) {
  if (invoice.paid) return invoiceTotal(invoice);
  return toMoney(invoice.paid_amount || 0);
}

function serializeInvoice(invoice) {
  const total = invoiceTotal(invoice);
  const paidAmount = paidAmountOf(invoice);
  const loads = Array.isArray(invoice.load_ids) ? invoice.load_ids : [];
  return {
    _id: invoice._id,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoiceDate || invoice.generated_at || null,
    due_date: invoice.dueDate || null,
    total,
    paid_amount: paidAmount,
    remaining: toMoney(Math.max(total - paidAmount, 0)),
    paid: invoice.paid === true,
    partial: invoice.paid !== true && paidAmount > 0,
    paid_date: invoice.paid_date || null,
    load_count: loads.length,
    load_numbers: loads.map((load) => load && load.load_number).filter(Boolean)
  };
}

function toPayment(invoice) {
  const serialized = serializeInvoice(invoice);
  if (serialized.paid_amount <= 0) return null;
  return {
    invoice_id: serialized._id,
    invoice_number: serialized.invoice_number,
    invoice_date: serialized.invoice_date,
    paid_date: serialized.paid_date,
    amount: serialized.paid_amount,
    total: serialized.total,
    remaining: serialized.remaining,
    status: serialized.paid ? 'paid' : 'partial'
  };
}

function serializeLoad(load) {
  const driver = load.driver_id && typeof load.driver_id === 'object' ? load.driver_id : null;
  let status = 'open';
  if (load.cancelled) status = 'cancelled';
  else if (load.invoiced) status = 'invoiced';
  else if (load.confirmed) status = 'confirmed';
  return {
    _id: load._id,
    load_number: load.load_number,
    pickup_date: load.pickup_date,
    delivery_date: load.delivery_date,
    pickup_city: load.pickup_city || '',
    pickup_state: load.pickup_state || '',
    delivery_city: load.delivery_city || '',
    delivery_state: load.delivery_state || '',
    carrier_pay: toMoney(load.carrier_pay),
    detention_rate: toMoney(load.detention_rate || 0),
    total_pay: getLoadTotalCarrierPay(load),
    tonu: load.tonu === true,
    cancelled: load.cancelled === true,
    invoiced: load.invoiced === true,
    confirmed: load.confirmed === true,
    status,
    driver_name: driver && driver.name ? driver.name : '',
    has_rate_confirmation: Boolean((load.rate_confirmation_path || '').toString().trim())
  };
}

function parseDayStart(value) {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseDayEnd(value) {
  if (!value) return null;
  const date = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function inRange(value, start, end) {
  if (!start && !end) return true;
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return false;
  if (start && date < start) return false;
  if (end && date > end) return false;
  return true;
}

async function loadCarrier(req, res) {
  const carrier = await Carrier.findById(req.carrierId).select('name aliases billTo');
  if (!carrier) {
    res.status(403).json({ error: 'This account is not linked to a carrier' });
    return null;
  }
  return carrier;
}

async function paymentStatusByInvoice(invoiceIds) {
  if (!invoiceIds.length) return new Map();
  const rows = await PaymentSubmission.find({
    invoice_id: { $in: invoiceIds },
    status: 'pending'
  }).select('invoice_id submitted_at');
  const proofs = new Map();
  rows.forEach((row) => {
    proofs.set(row.invoice_id.toString(), row);
  });
  return proofs;
}

async function serializeInvoicesWithProof(invoices) {
  const proofs = await paymentStatusByInvoice(invoices.map((invoice) => invoice._id));
  return invoices.map((invoice) => {
    const serialized = serializeInvoice(invoice);
    const proof = proofs.get(invoice._id.toString());
    serialized.payment_submitted = Boolean(proof);
    serialized.payment_submitted_at = proof ? proof.submitted_at : null;
    return serialized;
  });
}

async function findCarrierInvoices(carrier) {
  const carrierId = carrier._id.toString();
  const names = carrierMatchNames(carrier);
  const loadIds = await Load.find({ carrier_id: carrier._id }).distinct('_id');
  const nameClauses = names.flatMap((name) => {
    const pattern = new RegExp(`^${escapeRegex(name)}$`, 'i');
    return [{ carrier_name: pattern }, { 'billTo.name': pattern }];
  });
  const or = [];
  if (loadIds.length > 0) or.push({ load_ids: { $in: loadIds } });
  if (nameClauses.length > 0) or.push({ $or: nameClauses });
  if (or.length === 0) return [];

  const invoices = await Invoice.find({ $or: or }).populate('load_ids', 'load_number carrier_id');
  return invoices.filter((invoice) => invoiceBelongsToCarrier(invoice, carrierId, names));
}

function toAbsoluteRateConfirmationPath(rateConfirmationPath) {
  const normalized = (rateConfirmationPath || '').toString().replace(/\\/g, '/').trim();
  if (!normalized) return null;
  if (normalized.includes('..')) return null;
  if (!normalized.startsWith('uploads/')) return null;
  return path.join('/app', normalized);
}

router.get('/summary', async (req, res) => {
  try {
    const carrier = await loadCarrier(req, res);
    if (!carrier) return;

    const [invoices, loadCount, openLoadCount, recentLoads] = await Promise.all([
      findCarrierInvoices(carrier),
      Load.countDocuments({ carrier_id: carrier._id }),
      Load.countDocuments({
        carrier_id: carrier._id,
        cancelled: { $ne: true },
        invoiced: { $ne: true }
      }),
      Load.find({ carrier_id: carrier._id, cancelled: { $ne: true } })
        .populate('driver_id', 'name')
        .sort({ pickup_date: -1, created_at: -1 })
        .limit(6)
    ]);

    const serialized = (await serializeInvoicesWithProof(invoices))
      .sort((a, b) => new Date(b.invoice_date || 0) - new Date(a.invoice_date || 0));
    const payments = invoices
      .map(toPayment)
      .filter(Boolean)
      .sort((a, b) => new Date(b.paid_date || b.invoice_date || 0) - new Date(a.paid_date || a.invoice_date || 0));

    const outstanding = toMoney(serialized.reduce((sum, invoice) => sum + invoice.remaining, 0));
    const paidTotal = toMoney(serialized.reduce((sum, invoice) => sum + invoice.paid_amount, 0));

    res.json({
      carrier: { _id: carrier._id, name: carrier.name },
      account: {
        username: req.carrierUser.username,
        display_name: req.carrierUser.display_name || req.carrierUser.username
      },
      stats: {
        loads: loadCount,
        open_loads: openLoadCount,
        invoices: serialized.length,
        open_invoices: serialized.filter((invoice) => invoice.remaining > 0).length,
        outstanding,
        paid_total: paidTotal
      },
      recent_invoices: serialized.slice(0, 5),
      recent_payments: payments.slice(0, 5),
      recent_loads: recentLoads.map(serializeLoad)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/loads', async (req, res) => {
  try {
    const carrier = await loadCarrier(req, res);
    if (!carrier) return;

    const query = { carrier_id: carrier._id };
    const status = (req.query.status || 'all').toString();
    if (status === 'open') {
      query.cancelled = { $ne: true };
      query.invoiced = { $ne: true };
    } else if (status === 'invoiced') {
      query.invoiced = true;
      query.cancelled = { $ne: true };
    } else if (status === 'cancelled') {
      query.cancelled = true;
    }

    const loadNumber = (req.query.q || '').toString().trim();
    if (loadNumber) query.load_number = { $regex: escapeRegex(loadNumber), $options: 'i' };

    const start = parseDayStart(req.query.date_from);
    const end = parseDayEnd(req.query.date_to);
    if (start || end) {
      query.pickup_date = {};
      if (start) query.pickup_date.$gte = start;
      if (end) query.pickup_date.$lte = end;
    }

    const loads = await Load.find(query)
      .populate('driver_id', 'name')
      .sort({ pickup_date: -1, created_at: -1 })
      .limit(500);
    res.json(loads.map(serializeLoad));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/loads/:id/rate-confirmation', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Load not found' });
    }
    const load = await Load.findOne({
      _id: req.params.id,
      carrier_id: req.carrierId
    }).select('rate_confirmation_path load_number');
    if (!load) return res.status(404).json({ error: 'Load not found' });

    const absolutePath = toAbsoluteRateConfirmationPath(load.rate_confirmation_path);
    if (!absolutePath || !fs.existsSync(absolutePath)) {
      return res.status(404).json({ error: 'Rate confirmation file not found' });
    }

    const filename = `rate-confirmation-${(load.load_number || load._id).toString().replace(/[^\w.-]+/g, '_')}.pdf`;
    return res.sendFile(absolutePath, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`
      }
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.get('/invoices', async (req, res) => {
  try {
    const carrier = await loadCarrier(req, res);
    if (!carrier) return;
    const start = parseDayStart(req.query.date_from);
    const end = parseDayEnd(req.query.date_to);
    const status = (req.query.status || 'all').toString();

    let invoices = await serializeInvoicesWithProof(await findCarrierInvoices(carrier));
    invoices = invoices.filter((invoice) => inRange(invoice.invoice_date, start, end));
    if (status === 'paid') invoices = invoices.filter((invoice) => invoice.paid);
    else if (status === 'partial') invoices = invoices.filter((invoice) => invoice.partial);
    else if (status === 'unpaid') invoices = invoices.filter((invoice) => !invoice.paid && !invoice.partial);

    invoices.sort((a, b) => new Date(b.invoice_date || 0) - new Date(a.invoice_date || 0));
    res.json(invoices);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/payments', async (req, res) => {
  try {
    const carrier = await loadCarrier(req, res);
    if (!carrier) return;
    const start = parseDayStart(req.query.date_from);
    const end = parseDayEnd(req.query.date_to);
    const status = (req.query.status || 'all').toString();

    let payments = (await findCarrierInvoices(carrier)).map(toPayment).filter(Boolean);
    payments = payments.filter((payment) => inRange(payment.paid_date || payment.invoice_date, start, end));
    if (status === 'paid' || status === 'partial') {
      payments = payments.filter((payment) => payment.status === status);
    }
    payments.sort((a, b) => new Date(b.paid_date || b.invoice_date || 0) - new Date(a.paid_date || a.invoice_date || 0));
    res.json(payments);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/invoices/:id/payment-proof', (req, res) => {
  uploadPaymentProof.single('file')(req, res, async (uploadError) => {
    const uploadedPath = req.file && req.file.path;
    try {
      if (uploadError) {
        removeProofFile(uploadedPath);
        const message = uploadError.code === 'LIMIT_FILE_SIZE'
          ? 'File must be 15 MB or smaller.'
          : uploadError.message;
        return res.status(400).json({ error: message });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Choose a JPG, PNG, GIF, WEBP, or PDF to upload' });
      }
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        removeProofFile(uploadedPath);
        return res.status(404).json({ error: 'Invoice not found' });
      }

      const carrier = await loadCarrier(req, res);
      if (!carrier) {
        removeProofFile(uploadedPath);
        return;
      }

      const invoices = await findCarrierInvoices(carrier);
      const invoice = invoices.find((item) => item._id.toString() === req.params.id);
      if (!invoice) {
        removeProofFile(uploadedPath);
        return res.status(404).json({ error: 'Invoice not found' });
      }

      const serialized = serializeInvoice(invoice);
      if (serialized.paid || serialized.remaining <= 0) {
        removeProofFile(uploadedPath);
        return res.status(400).json({ error: 'This invoice is already paid' });
      }

      const existing = await PaymentSubmission.findOne({
        invoice_id: invoice._id,
        status: 'pending'
      });
      const previousPath = existing ? existing.file_path : null;

      const submission = existing || new PaymentSubmission({
        invoice_id: invoice._id,
        carrier_id: carrier._id
      });
      submission.carrier_id = carrier._id;
      submission.submitted_by = req.carrierUser._id;
      submission.carrier_name = carrier.name || '';
      submission.invoice_number = serialized.invoice_number || '';
      submission.amount = serialized.total;
      submission.file_path = req.file.path;
      submission.original_filename = req.file.originalname || '';
      submission.mime_type = req.file.mimetype || '';
      submission.status = 'pending';
      submission.submitted_at = new Date();
      submission.reviewed_at = null;
      await submission.save();

      if (previousPath && previousPath !== submission.file_path) {
        removeProofFile(previousPath);
      }

      return res.status(existing ? 200 : 201).json({
        invoice_id: invoice._id,
        status: 'pending',
        submitted_at: submission.submitted_at,
        amount: serialized.total
      });
    } catch (error) {
      removeProofFile(uploadedPath);
      return res.status(500).json({ error: error.message });
    }
  });
});

router.get('/invoices/:id/pdf', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    const carrier = await loadCarrier(req, res);
    if (!carrier) return;

    const invoices = await findCarrierInvoices(carrier);
    const invoice = invoices.find((item) => item._id.toString() === req.params.id);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (!invoice.pdf_path || !fs.existsSync(invoice.pdf_path)) {
      return res.status(404).json({ error: 'PDF file not found' });
    }

    const filename = `${(invoice.invoice_number || 'invoice').toString().replace(/[^\w.-]+/g, '_')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    fs.createReadStream(invoice.pdf_path).pipe(res);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
