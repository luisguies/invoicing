const fs = require('fs');
const path = require('path');
const multer = require('multer');

const proofDir = path.join(process.cwd(), 'uploads', 'payment-proofs');

const ALLOWED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.heic', '.heif', '.pdf'
]);

const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/tiff',
  'image/heic',
  'image/heif',
  'application/pdf'
]);

function ensureProofDir() {
  if (!fs.existsSync(proofDir)) {
    fs.mkdirSync(proofDir, { recursive: true });
  }
}

function isAllowedProof(file) {
  const extension = path.extname(file && file.originalname || '').toLowerCase();
  const type = ((file && file.mimetype) || '').toLowerCase();
  return ALLOWED_EXTENSIONS.has(extension) || ALLOWED_TYPES.has(type);
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureProofDir();
    cb(null, proofDir);
  },
  filename: (req, file, cb) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const safeExtension = ALLOWED_EXTENSIONS.has(extension) ? extension : '';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExtension}`);
  }
});

const uploadPaymentProof = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (isAllowedProof(file)) {
      cb(null, true);
    } else {
      cb(new Error('Upload a JPG, PNG, GIF, WEBP, or PDF'));
    }
  },
  limits: { fileSize: 15 * 1024 * 1024 }
});

function safeProofPath(filePath) {
  if (!filePath) return null;
  const resolved = path.resolve(filePath);
  const root = path.resolve(proofDir);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

function contentTypeForProof(filePath, mimeType) {
  const extension = path.extname(filePath || '').toLowerCase();
  const types = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.tif': 'image/tiff',
    '.tiff': 'image/tiff',
    '.heic': 'image/heic',
    '.heif': 'image/heif',
    '.pdf': 'application/pdf'
  };
  if (types[extension]) return types[extension];
  const type = (mimeType || '').toLowerCase();
  if (type === 'image/jpg' || type === 'image/pjpeg') return 'image/jpeg';
  if (ALLOWED_TYPES.has(type)) return type;
  return 'application/octet-stream';
}

function removeProofFile(filePath) {
  const resolved = safeProofPath(filePath);
  if (!resolved || !fs.existsSync(resolved)) return;
  try {
    fs.unlinkSync(resolved);
  } catch (error) {
    console.error('Failed to delete payment proof:', error);
  }
}

module.exports = {
  uploadPaymentProof,
  safeProofPath,
  contentTypeForProof,
  removeProofFile
};
