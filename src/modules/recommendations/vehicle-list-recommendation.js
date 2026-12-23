import { readFileSync } from 'node:fs';

const policy = JSON.parse(readFileSync(new URL('./smc_vehicle_recommendation.json', import.meta.url), 'utf8'));
const fleetNames = {
  e_class: ['mercedes e class', 'e class'],
  toyota_alphard: ['toyota alphard / vellfire', 'toyota alphard'],
  v_class: ['mercedes v-class (new)', 'v class'],
  '13_seater_13p_no_luggage': ['toyota hiace 13 seater minibus', '13 seater'],
  '13_seater_9p_9l': ['toyota hiace 13 seater minibus', '13 seater'],
};

const profilesByName = new Map();
for (const profile of policy.vehicles) {
  for (const name of fleetNames[profile.id] ?? [profile.name.toLowerCase()]) {
    const profiles = profilesByName.get(name) ?? [];
    profiles.push({ ...profile.capacity.maximum, priority: profile.recommendation_priority });
    profilesByName.set(name, profiles);
  }
}
const seatsByName = new Map([...profilesByName].map(([name, profiles]) =>
  [name, Math.max(...profiles.map(profile => profile.passengers))]));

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
    for (const vehicle of vehicles) {
      if (vehicle.status === 'inactive' || vehicle.isActive === false || !Object.keys(vehicle.prices ?? {}).length) { continue; }
      if ((vehicle.wheelchairCapacity > 0) !== Boolean(requirements.wheelchair)) { continue; }
      const name = vehicle.name?.trim().toLowerCase();
      const profiles = requirements.wheelchair
        ? [wheelchairProfile(vehicle, requirements.luggage)]
        : profilesByName.get(name) ?? [];
      for (const profile of profiles) {
        if (profile.passengers >= requirements.persons && profile.luggages >= requirements.luggage) {
          candidates.push({ ...profile, seats: seatsByName.get(name), id: vehicle.id });
        }
      }
    }
  }
  candidates.sort(requirements?.wheelchair
    ? (a, b) => a.priority - b.priority || a.passengers + a.luggages - b.passengers - b.luggages ||
      a.passengers - b.passengers || a.luggages - b.luggages || a.id - b.id
    : (a, b) => a.seats - b.seats || a.luggages - b.luggages || a.priority - b.priority || a.id - b.id);
  const best = candidates[0];
  return { data: vehicles.map(vehicle => ({ ...vehicle, recommendation: best?.id === vehicle.id })),
    ...(requirements && !best ? policy.recommendation_logic.no_match : {}) };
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
