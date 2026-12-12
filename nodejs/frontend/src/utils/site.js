const INVOICE_HOST = 'invoice.spotrans.com';
const CARRIER_HOST = 'carriers.spotrans.com';

export function getSite() {
  const host = window.location.hostname.toLowerCase();
  if (host === CARRIER_HOST || host.startsWith('carriers.')) return 'carrier';
  return 'staff';
}

export function officeUrl() {
  return `https://${INVOICE_HOST}`;
}

export function carrierUrl() {
  return `https://${CARRIER_HOST}`;
}
