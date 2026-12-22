const mongoose = require('mongoose');

// MongoDB connection
const connectDB = async () => {
  try {
    const mongoURI = process.env.MONGODB_URI || 'mongodb://mongodb:27017/invoicing';
    await mongoose.connect(mongoURI);
    console.log('MongoDB connected successfully');
  } catch (error) {
    console.error('MongoDB connection error:', error);
    process.exit(1);
  }
};

// Load Schema
const loadSchema = new mongoose.Schema({
  carrier_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Carrier',
    required: false,
    default: null
  },
  carrier_raw_extracted: {
    type: String,
    trim: true
  },
  carrier_source: {
    type: String,
    enum: ['ocr', 'alias', 'manual'],
    default: 'ocr'
  },
  needs_review: {
    type: Boolean,
    default: false
  },
  review_reason: {
    type: String,
    trim: true
  },
  driver_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver',
    required: false
  },
  load_number: {
    type: String,
    required: true
  },
  carrier_pay: {
    type: Number,
    required: true
  },
  pickup_date: {
    type: Date,
    required: true
  },
  delivery_date: {
    type: Date,
    required: true
  },
  // Auto-assigned invoice week fields (derived from pickup_date + delivery_date)
  // invoice_monday is stored as UTC midnight datetime.
  invoice_monday: {
    type: Date,
    required: false,
    default: null,
    index: true
  },
  // invoice_week_id is YYYY-MM-DD (same date as invoice_monday, UTC).
  invoice_week_id: {
    type: String,
    required: false,
    default: null,
    index: true
  },
  pickup_city: {
    type: String,
    required: false,
    default: '',
    trim: true
  },
  pickup_state: {
    type: String,
    required: false,
    default: '',
    trim: true
  },
  delivery_city: {
    type: String,
    required: false,
    default: '',
    trim: true
  },
  delivery_state: {
    type: String,
    required: false,
    default: '',
    trim: true
  },
  pdf_filename: {
    type: String,
    required: true
  },
  rate_confirmation_path: {
    type: String,
    required: false,
    default: null,
    trim: true
  },
  tonu: {
    type: Boolean,
    default: false
  },
  tonu_received: {
    type: Boolean,
    default: false
  },
  detention_rate: {
    type: Number,
    required: false,
    default: 0,
    min: 0
  },
  cancelled: {
    type: Boolean,
    default: false
  },
  confirmed: {
    type: Boolean,
    default: false
  },
  invoiced: {
    type: Boolean,
    default: false,
    index: true
  },
  date_conflict_ids: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Load'
  }],
  // Driver conflicts are informational only (never block saving/assignment).
  // A conflict exists iff [pickup, delivery) intervals overlap with another load for the same driver.
  driver_conflict: {
    type: Boolean,
    default: false
  },
  driver_conflict_ids: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Load'
  }],
  // Duplicate load number conflicts are informational only (never block saving/assignment).
  // A conflict exists when two (or more) non-cancelled loads share the same carrier_id + load_number.
  duplicate_conflict: {
    type: Boolean,
    default: false
  },
  duplicate_conflict_ids: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Load'
  }],
  sub_dispatcher_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Dispatcher',
    default: null
  },
  created_at: {
    type: Date,
    default: Date.now
  }
});

// Carrier Schema
const carrierSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  aliases: [{
    type: String,
    trim: true
  }],
  billTo: {
    name: { type: String, trim: true },
    cityStateZip: { type: String, trim: true },
    phone: { type: String, trim: true }
  },
  usdot: {
    type: String,
    trim: true,
    required: false
  },
  mcNumber: {
    type: String,
    trim: true,
    required: false
  },
  myCarrierPacketPassword: {
    type: String,
    trim: true,
    required: false
  },
  rmisId: {
    type: String,
    trim: true,
    required: false
  },
  rmisZip: {
    type: String,
    trim: true,
    required: false
  },
  highwayPhone: {
    type: String,
    trim: true,
    required: false
  },
  driver_ids: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Driver'
  }],
  created_at: {
    type: Date,
    default: Date.now
  },
  updated_at: {
    type: Date,
    default: Date.now
  }
});

// Update updated_at on save
carrierSchema.pre('save', function(next) {
  this.updated_at = Date.now();
  next();
});

// Driver Schema
const driverSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  aliases: [{
    type: String,
    trim: true
  }],
  groupLabel: {
    type: String,
    trim: true,
    required: false
  },
  color: {
    type: String,
    trim: true,
    required: false,
    default: null
  },
  carrier_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Carrier',
    required: true
  },
  phone: {
    type: String,
    trim: true,
    required: false
  },
  phone2: {
    type: String,
    trim: true,
    required: false
  },
  email: {
    type: String,
    trim: true,
    required: false
  },
  positionDriver: {
    type: Boolean,
    default: true
  },
  positionOwner: {
    type: Boolean,
    default: false
  },
  truckType: {
    type: String,
    trim: true,
    required: false
  },
  truckNumber: {
    type: String,
    trim: true,
    required: false
  },
  trailerNumber: {
    type: String,
    trim: true,
    required: false
  },
  tagTarp4ft: {
    type: Boolean,
    default: false
  },
  tagTarp6ft: {
    type: Boolean,
    default: false
  },
  tagTarp8ft: {
    type: Boolean,
    default: false
  },
  tagTwic: {
    type: Boolean,
    default: false
  },
  tagTanker: {
    type: Boolean,
    default: false
  },
  tagPipeStakes: {
    type: Boolean,
    default: false
  },
  hardwood4x4Count: {
    type: Number,
    required: false,
    min: 0
  },
  softwood4x4Count: {
    type: Number,
    required: false,
    min: 0
  },
  chainCount: {
    type: Number,
    required: false,
    min: 0
  },
  coilRackCount: {
    type: Number,
    required: false,
    min: 0
  },
  active: {
    type: Boolean,
    default: true
  },
  needsLoad: {
    type: String,
    trim: true,
    required: false
  },
  notes: {
    type: String,
    trim: true,
    required: false
  },
  created_at: {
    type: Date,
    default: Date.now
  },
  updated_at: {
    type: Date,
    default: Date.now
  }
});

// Update updated_at on save
driverSchema.pre('save', function(next) {
  this.updated_at = Date.now();
  next();
});

// Invoice Rules Schema
const invoiceRuleSchema = new mongoose.Schema({
  rule_name: {
    type: String,
    required: true
  },
  earliest_pickup_date: {
    type: Date,
    required: false
  },
  latest_delivery_date: {
    type: Date,
    required: false
  },
  carrier_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Carrier',
    required: false
  },
  created_at: {
    type: Date,
    default: Date.now
  }
});

// Settings Schema (for global application settings)
const settingsSchema = new mongoose.Schema({
  defaultRate: {
    type: Number,
    default: 5.0 // Default 5% rate
  },
  billTo: {
    name: { type: String, trim: true },
    cityStateZip: { type: String, trim: true },
    phone: { type: String, trim: true }
  },
  hideInvoicedLoads: {
    type: Boolean,
    default: false
  },
  driverLocationApiKey: {
    type: String,
    trim: true,
    default: ''
  },
  updated_at: {
    type: Date,
    default: Date.now
  }
}, {
  // Only allow one settings document
  collection: 'settings'
});

// Update updated_at on save
settingsSchema.pre('save', function(next) {
  this.updated_at = Date.now();
  next();
});

// Carrier Alias Schema
const carrierAliasSchema = new mongoose.Schema({
  alias_raw: {
    type: String,
    required: true,
    trim: true
  },
  alias_normalized: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  carrier_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Carrier',
    required: true
  },
  created_at: {
    type: Date,
    default: Date.now
  }
});

// Dispatcher Schema
const dispatcherSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  payableTo: {
    name: { type: String, trim: true },
    cityStateZip: { type: String, trim: true },
    phone: { type: String, trim: true }
  },
  isActive: {
    type: Boolean,
    default: false
  },
  parent_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Dispatcher',
    default: null
  },
  created_at: {
    type: Date,
    default: Date.now
  },
  updated_at: {
    type: Date,
    default: Date.now
  }
});

// Update updated_at on save
dispatcherSchema.pre('save', function(next) {
  this.updated_at = Date.now();
  next();
});

// Invoices Schema
const invoiceSchema = new mongoose.Schema({
  invoice_number: {
    type: String,
    required: true,
    unique: true
  },
  load_ids: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Load'
  }],
  generated_at: {
    type: Date,
    default: Date.now
  },
  pdf_path: {
    type: String,
    required: true
  },
  invoiceDate: {
    type: Date
  },
  dueDate: {
    type: Date
  },
  billTo: {
    name: { type: String, trim: true },
    cityStateZip: { type: String, trim: true },
    phone: { type: String, trim: true }
  },
  payableTo: {
    name: { type: String, trim: true },
    cityStateZip: { type: String, trim: true },
    phone: { type: String, trim: true }
  },
  subtotal: {
    type: Number,
    default: 0
  },
  postage: {
    type: Number,
    default: 0
  },
  total: {
    type: Number,
    default: 0
  },
  balanceDue: {
    type: Number,
    default: 0
  },
  paid: {
    type: Boolean,
    default: false
  },
  is_partial_payment: {
    type: Boolean,
    default: false
  },
  paid_amount: {
    type: Number,
    default: 0,
    min: 0
  },
  paid_date: {
    type: Date,
    default: null
  },
  cta: {
    type: String,
    trim: true
  },
  paymentLine: {
    type: String,
    trim: true
  },
  groups: [{
    groupLabel: String,
    groupRate: String,
    lines: [{
      pickupDate: String,
      deliveryDate: String,
      originCityState: String,
      destCityState: String,
      price: String,
      ratePercent: String,
      amount: String
    }]
  }],
  // For uploaded old invoices (no load_ids): carrier name parsed from filename
  carrier_name: {
    type: String,
    trim: true,
    default: null
  }
});

// Carrier-uploaded proof of payment, waiting for the office to confirm.
const paymentSubmissionSchema = new mongoose.Schema({
  invoice_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Invoice',
    required: true,
    index: true
  },
  carrier_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Carrier',
    required: true,
    index: true
  },
  submitted_by: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  carrier_name: {
    type: String,
    trim: true,
    default: ''
  },
  invoice_number: {
    type: String,
    trim: true,
    default: ''
  },
  amount: {
    type: Number,
    default: 0
  },
  file_path: {
    type: String,
    required: true
  },
  original_filename: {
    type: String,
    trim: true,
    default: ''
  },
  mime_type: {
    type: String,
    trim: true,
    default: ''
  },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'rejected'],
    default: 'pending',
    index: true
  },
  submitted_at: {
    type: Date,
    default: Date.now
  },
  reviewed_at: {
    type: Date,
    default: null
  }
});

// Carrier portal users. Office staff keep using the shared LOGIN_PASSWORD.
const userSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true
  },
  password_hash: {
    type: String,
    required: true,
    select: false
  },
  role: {
    type: String,
    enum: ['carrier'],
    default: 'carrier',
    required: true
  },
  carrier_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Carrier',
    required: true,
    index: true
  },
  display_name: {
    type: String,
    trim: true,
    default: ''
  },
  active: {
    type: Boolean,
    default: true
  },
  created_at: {
    type: Date,
    default: Date.now
  },
  updated_at: {
    type: Date,
    default: Date.now
  }
});

userSchema.pre('save', function(next) {
  this.updated_at = Date.now();
  next();
});

// Create models
const Load = mongoose.model('Load', loadSchema);
const Carrier = mongoose.model('Carrier', carrierSchema);
const Driver = mongoose.model('Driver', driverSchema);
const InvoiceRule = mongoose.model('InvoiceRule', invoiceRuleSchema);
const Invoice = mongoose.model('Invoice', invoiceSchema);
const PaymentSubmission = mongoose.model('PaymentSubmission', paymentSubmissionSchema);
const Dispatcher = mongoose.model('Dispatcher', dispatcherSchema);
const Settings = mongoose.model('Settings', settingsSchema);
const CarrierAlias = mongoose.model('CarrierAlias', carrierAliasSchema);
const User = mongoose.model('User', userSchema);

module.exports = {
  connectDB,
  Load,
  Carrier,
  Driver,
  InvoiceRule,
  Invoice,
  PaymentSubmission,
  Dispatcher,
  Settings,
  CarrierAlias,
  User
};

