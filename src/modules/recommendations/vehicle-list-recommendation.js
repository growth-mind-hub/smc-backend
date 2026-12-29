import { readFileSync } from 'node:fs';

const policy = JSON.parse(readFileSync(new URL('./smc_vehicle_recommendation.json', import.meta.url), 'utf8'));
const vehicleByName = new Map(Object.entries(policy.vehicles).flatMap(([vehicle, names]) =>
  names.map(name => [name.toLowerCase(), vehicle])));
const within = (value, [min, max]) => value >= min && value <= max;

export function parseRequirements(query) {
  const details = [];
  for (const key of Object.keys(query)) {
    if (!['persons', 'luggage', 'wheelchair'].includes(key)) { details.push(`${key} is not supported.`); }
  }
  if (!Object.hasOwn(query, 'persons') && !Object.hasOwn(query, 'luggage') && !Object.hasOwn(query, 'wheelchair')) {
    return { requirements: null, details };
  }
  for (const [key, minimum] of [['persons', query.wheelchair === 'true' ? 0 : 1], ['luggage', 0]]) {
    if (typeof query[key] !== 'string' || !/^\d{1,3}$/.test(query[key]) || Number(query[key]) < minimum || Number(query[key]) > 100) {
      details.push(`${key} must be an integer between ${minimum} and 100.`);
    }
  }
  if (query.wheelchair !== undefined && !['true', 'false'].includes(query.wheelchair)) {
    details.push('wheelchair must be true or false.');
  }
  return { requirements: { persons: Number(query.persons), luggage: Number(query.luggage),
    ...(query.wheelchair !== undefined ? { wheelchair: query.wheelchair === 'true' } : {}) }, details };
}

export function annotateVehicles(vehicles, requirements) {
  const candidates = [];
  if (requirements) {
    const match = policy.rules.find(rule => within(requirements.persons, rule.passengers) &&
      within(requirements.luggage, rule.bags));
    for (const vehicle of vehicles) {
      if (vehicle.status === 'inactive' || vehicle.isActive === false || !Object.keys(vehicle.prices ?? {}).length) { continue; }
      if ((vehicle.wheelchairCapacity > 0) !== Boolean(requirements.wheelchair)) { continue; }
      if (!requirements.wheelchair) {
        const vehicleType = vehicleByName.get(vehicle.name?.trim().toLowerCase());
        if (match && vehicleType && (vehicleType === match.vehicle || vehicleType === match.fallback)) {
          candidates.push({ id: vehicle.id, priority: vehicleType === match.vehicle ? 0 : 1 });
        }
        continue;
      }
      const profile = wheelchairProfile(vehicle, requirements.luggage);
      if (profile.passengers >= requirements.persons && profile.luggages >= requirements.luggage) {
        candidates.push({ ...profile, id: vehicle.id });
      }
    }
  }
  candidates.sort(requirements?.wheelchair
    ? (a, b) => a.priority - b.priority || a.passengers + a.luggages - b.passengers - b.luggages ||
      a.passengers - b.passengers || a.luggages - b.luggages || a.id - b.id
    : (a, b) => a.priority - b.priority || a.id - b.id);
  const best = candidates[0];
  return { data: vehicles.map(vehicle => ({ ...vehicle, recommendation: best?.id === vehicle.id })),
    ...(requirements && !best ? policy.no_match : {}) };
}
function wheelchairProfile(vehicle, luggage) {
  const capacity = Number.isInteger(vehicle.passengerCapacity) ? vehicle.passengerCapacity : -1;
  return {
    passengers: luggage > 0 && Number.isInteger(vehicle.passengerCapacityWithLuggage)
      ? Math.min(capacity, vehicle.passengerCapacityWithLuggage) : capacity,
    luggages: Number.isInteger(vehicle.luggageCapacity) ? vehicle.luggageCapacity : 0,
    priority: vehicle.recommendationPriority ?? 100,
  };
}
