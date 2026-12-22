const express = require('express');
const cors = require('cors');
const session = require('express-session');
require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB, User } = require('./db/database');

const app = express();
const PORT = process.env.PORT || 5000;

// Connect to MongoDB
connectDB();

// Middleware
app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps or curl requests)
    if (!origin) return callback(null, true);
    
    // Allow localhost and the server IP
    const allowedOrigins = [
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      process.env.FRONTEND_URL
    ].filter(Boolean);
    
    // Also allow any origin that matches the pattern (for development)
    if (process.env.NODE_ENV === 'development') {
      return callback(null, true);
    }
    
    if (allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(null, true); // Allow all in development
    }
  },
  credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.set('trust proxy', 1);

function requestHostname(req) {
  const raw = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
  return raw.split(':')[0];
}

function siteFromRequest(req) {
  const host = requestHostname(req);
  const carrierHost = (process.env.CARRIER_HOST || 'carriers.spotrans.com').toLowerCase();
  if (host === carrierHost || host.startsWith('carriers.')) return 'carrier';
  return 'staff';
}

function buildSession(name) {
  return session({
    name,
    secret: process.env.SESSION_SECRET || 'invoicing-secret-key-change-in-production',
    resave: false,
    saveUninitialized: false,
    proxy: true,
    cookie: {
      secure: false,
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000 * 30 // 30 days
    }
  });
}

const staffSession = buildSession('invoice.sid');
const carrierSession = buildSession('carrier.sid');

app.use((req, res, next) => {
  req.site = siteFromRequest(req);
  const handler = req.site === 'carrier' ? carrierSession : staffSession;
  handler(req, res, (err) => {
    if (err) return next(err);
    if (req.session && req.session.cookie) {
      req.session.cookie.secure = req.secure === true;
    }
    next();
  });
});

// Office sessions created before roles existed have no role and stay staff.
const requireStaff = (req, res, next) => {
  if (!req.session || !req.session.authenticated) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (req.site === 'carrier' || req.session.role === 'carrier') {
    return res.status(403).json({ error: 'Not available for carrier accounts' });
  }
  return next();
};

const requireCarrier = async (req, res, next) => {
  try {
    if (req.site !== 'carrier') {
      return res.status(403).json({ error: 'Carrier portal is served on carriers.spotrans.com' });
    }
    if (!req.session || !req.session.authenticated || req.session.role !== 'carrier') {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!mongoose.Types.ObjectId.isValid(req.session.userId)) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const user = await User.findById(req.session.userId).select('username display_name active carrier_id');
    if (!user || !user.active || !user.carrier_id) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    req.carrierUser = user;
    req.carrierId = user.carrier_id.toString();
    req.session.carrierId = req.carrierId;
    return next();
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

// Public routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/agent', require('./routes/agent'));
app.use('/api/driver-locations', require('./routes/driverLocations'));

// Office routes
app.use('/api/upload', requireStaff, require('./routes/upload'));
app.use('/api/loads', requireStaff, require('./routes/loads'));
app.use('/api/carriers', requireStaff, require('./routes/carriers'));
app.use('/api/drivers', requireStaff, require('./routes/drivers'));
app.use('/api/rules', requireStaff, require('./routes/rules'));
app.use('/api/invoices', requireStaff, require('./routes/invoices'));
app.use('/api/dispatchers', requireStaff, require('./routes/dispatchers'));
app.use('/api/settings', requireStaff, require('./routes/settings'));
app.use('/api/users', requireStaff, require('./routes/users'));

// Carrier portal
app.use('/api/carrier-portal', requireCarrier, require('./routes/carrierPortal'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Backend is running' });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Backend server running on port ${PORT}`);
});

