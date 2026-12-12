const { Load } = require('../db/database');
const { checkAndUpdateConflicts } = require('./loadConflictService');
const { recalculateDriverConflictsForDriver, checkAndUpdateDriverConflictsForLoad } = require('./driverConflictService');
const { recalculateDuplicateConflictsForCarrierLoadNumber, checkAndUpdateDuplicateConflictsForLoad } = require('./duplicateLoadConflictService');

async function populateLoad(loadId) {
  return Load.findById(loadId)
    .populate('carrier_id', 'name aliases')
    .populate('driver_id', 'name aliases')
    .populate('date_conflict_ids', 'load_number pickup_date delivery_date')
    .populate('driver_conflict_ids', 'load_number pickup_date delivery_date')
    .populate('duplicate_conflict_ids', 'load_number pickup_date delivery_date');
}

async function persistNewLoad(loadData) {
  const load = new Load(loadData);
  await load.save();

  if (load.pickup_date && load.delivery_date) {
    try {
      await checkAndUpdateConflicts(
        load._id,
        load.pickup_date,
        load.delivery_date,
        load.driver_id
      );
    } catch (error) {
      console.error('Date conflict recalculation failed (agent create):', error);
    }
  }

  try {
    if (load.driver_id && load.pickup_date && load.delivery_date) {
      await recalculateDriverConflictsForDriver(load.driver_id);
    } else {
      await checkAndUpdateDriverConflictsForLoad(load._id, load.pickup_date, load.delivery_date, load.driver_id);
    }
  } catch (error) {
    console.error('Driver conflict recalculation failed (agent create):', error);
  }

  try {
    if (load.carrier_id && load.load_number) {
      await recalculateDuplicateConflictsForCarrierLoadNumber(load.carrier_id, load.load_number);
    } else {
      await checkAndUpdateDuplicateConflictsForLoad(load._id, load.carrier_id, load.load_number);
    }
  } catch (error) {
    console.error('Duplicate conflict recalculation failed (agent create):', error);
  }

  return populateLoad(load._id);
}

module.exports = { persistNewLoad, populateLoad };
