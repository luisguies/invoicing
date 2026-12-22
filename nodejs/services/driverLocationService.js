const { Driver, Load } = require('../db/database');

const STATE_NAME_TO_CODE = {
  ALABAMA: 'AL',
  ALASKA: 'AK',
  ARIZONA: 'AZ',
  ARKANSAS: 'AR',
  CALIFORNIA: 'CA',
  COLORADO: 'CO',
  CONNECTICUT: 'CT',
  DELAWARE: 'DE',
  'DISTRICT OF COLUMBIA': 'DC',
  FLORIDA: 'FL',
  GEORGIA: 'GA',
  HAWAII: 'HI',
  IDAHO: 'ID',
  ILLINOIS: 'IL',
  INDIANA: 'IN',
  IOWA: 'IA',
  KANSAS: 'KS',
  KENTUCKY: 'KY',
  LOUISIANA: 'LA',
  MAINE: 'ME',
  MARYLAND: 'MD',
  MASSACHUSETTS: 'MA',
  MICHIGAN: 'MI',
  MINNESOTA: 'MN',
  MISSISSIPPI: 'MS',
  MISSOURI: 'MO',
  MONTANA: 'MT',
  NEBRASKA: 'NE',
  NEVADA: 'NV',
  'NEW HAMPSHIRE': 'NH',
  'NEW JERSEY': 'NJ',
  'NEW MEXICO': 'NM',
  'NEW YORK': 'NY',
  'NORTH CAROLINA': 'NC',
  'NORTH DAKOTA': 'ND',
  OHIO: 'OH',
  OKLAHOMA: 'OK',
  OREGON: 'OR',
  PENNSYLVANIA: 'PA',
  'RHODE ISLAND': 'RI',
  'SOUTH CAROLINA': 'SC',
  'SOUTH DAKOTA': 'SD',
  TENNESSEE: 'TN',
  TEXAS: 'TX',
  UTAH: 'UT',
  VERMONT: 'VT',
  VIRGINIA: 'VA',
  WASHINGTON: 'WA',
  'WEST VIRGINIA': 'WV',
  WISCONSIN: 'WI',
  WYOMING: 'WY'
};

function toStateCode(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const upper = raw.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) return upper;
  if (STATE_NAME_TO_CODE[upper]) return STATE_NAME_TO_CODE[upper];
  const compact = upper.replace(/[^A-Z]+/g, ' ').trim();
  if (STATE_NAME_TO_CODE[compact]) return STATE_NAME_TO_CODE[compact];
  return upper;
}

function formatUtcDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function compareLoadsByLatestDelivery(a, b) {
  const deliveryDiff = new Date(b.delivery_date || 0) - new Date(a.delivery_date || 0);
  if (deliveryDiff !== 0) return deliveryDiff;
  const pickupDiff = new Date(b.pickup_date || 0) - new Date(a.pickup_date || 0);
  if (pickupDiff !== 0) return pickupDiff;
  const createdDiff = new Date(b.created_at || 0) - new Date(a.created_at || 0);
  if (createdDiff !== 0) return createdDiff;
  return String(b._id).localeCompare(String(a._id));
}

function pickLatestAssignedLoad(loads) {
  if (!loads || !loads.length) return null;
  return [...loads].sort(compareLoadsByLatestDelivery)[0];
}

function serializeDriverLocation(driver, load) {
  const carrier = driver.carrier_id && driver.carrier_id.name
    ? { id: String(driver.carrier_id._id || driver.carrier_id), name: driver.carrier_id.name }
    : null;

  return {
    id: String(driver._id),
    name: driver.name || '',
    carrier,
    delivery_city: load ? String(load.delivery_city || '').trim() : '',
    delivery_state: load ? toStateCode(load.delivery_state) : '',
    delivery_date: load ? formatUtcDate(load.delivery_date) : null
  };
}

async function listActiveDriverDeliveryLocations() {
  const drivers = await Driver.find({ active: { $ne: false } })
    .populate('carrier_id', 'name')
    .lean();

  drivers.sort((a, b) => {
    const carrierA = (a.carrier_id?.name || '').toLowerCase();
    const carrierB = (b.carrier_id?.name || '').toLowerCase();
    if (carrierA !== carrierB) return carrierA.localeCompare(carrierB);
    return (a.name || '').toLowerCase().localeCompare((b.name || '').toLowerCase());
  });

  const driverIds = drivers.map((driver) => driver._id);
  if (driverIds.length === 0) return [];

  const loads = await Load.find({
    driver_id: { $in: driverIds },
    cancelled: { $ne: true }
  })
    .select('driver_id delivery_city delivery_state delivery_date pickup_date created_at')
    .lean();

  const byDriver = new Map();
  for (const load of loads) {
    const id = String(load.driver_id);
    if (!byDriver.has(id)) byDriver.set(id, []);
    byDriver.get(id).push(load);
  }

  return drivers.map((driver) => {
    const latest = pickLatestAssignedLoad(byDriver.get(String(driver._id)) || []);
    return serializeDriverLocation(driver, latest);
  });
}

module.exports = {
  toStateCode,
  pickLatestAssignedLoad,
  listActiveDriverDeliveryLocations
};
