import test from 'node:test';
import assert from 'node:assert/strict';
import { annotateVehicles, parseRequirements } from '../src/modules/recommendations/vehicle-list-recommendation.js';

const vehicle = (id, name, passengers, bags, withBags, priority, wheelchair = 0) => ({
  id, name, status: 'active', isActive: true, passengerCapacity: passengers, luggageCapacity: bags,
  passengerCapacityWithLuggage: withBags, recommendationPriority: priority, wheelchairCapacity: wheelchair,
  prices: { arrival: { amount: 80 } },
});
const fleet = [vehicle(1, 'Mercedes E Class', 3, 3, 3, 10), vehicle(2, 'Mercedes S Class', 3, 3, 3, 10),
  vehicle(3, 'Toyota Alphard / Vellfire', 6, 4, 4, 25), vehicle(4, 'Mercedes Vito/Viano', 7, 6, 7, 100),
  vehicle(5, 'Mercedes V-Class (New)', 7, 7, 7, 20),
  vehicle(6, 'Toyota Hiace 13 seater Minibus', 13, 9, 9, 30),
  vehicle(8, '7 Seater Maxi Cab Wheelchair', 3, null, 3, 10, 1),
  vehicle(11, '9 Seater Maxi Cab Wheelchair', 5, null, 5, 20, 1),
  vehicle(9, '23 Seater Coaches', 23, 0, 0, 40), vehicle(10, '40 Seater Coaches', 40, 40, 30, 50)];
const best = (persons, luggage, wheelchair = false, vehicles = fleet) => annotateVehicles(vehicles,
  { persons, luggage, wheelchair }).data.find(v => v.recommendation)?.id;

test('standard recommendations use both request ranges', () => {
  assert.equal(best(1, 0), 1);
  assert.equal(best(2, 2), 1);
  assert.equal(best(2, 3), 3);
  assert.equal(best(3, 3), 3);
  assert.equal(best(2, 4), 5);
  assert.equal(best(4, 1), 5);
  assert.equal(best(7, 7), 4);
});
test('five passengers match V-Class with five bags and Vito/Viano with seven bags', () => {
  assert.equal(best(5, 5), 5);
  assert.equal(best(5, 7), 4);
});

test('a missing configured vehicle does not substitute a different vehicle', () => {
  assert.equal(best(3, 0), 3);
  assert.equal(best(4, 4), 5);
  assert.equal(best(6, 0), 5);
  assert.equal(best(6, 0, false, fleet.filter(v => v.id !== 5)), undefined);
});

test('13-seater supports thirteen without luggage or nine passengers with nine bags', () => {
  assert.equal(best(8, 7), 6);
  assert.equal(best(7, 8), 6);
  assert.equal(best(9, 9), 6);
  assert.equal(best(13, 0), 6);
  assert.equal(best(10, 1), undefined);
  assert.equal(best(9, 10), 9);
});
test('larger vehicles match documented passenger and luggage combinations', () => {
  const expanded = [...fleet, vehicle(15, 'Mercedes Sprinter W907 15-Seater', 15, 8, 12, 35),
    vehicle(18, '18 Seater', 18, 8, 15, 36)];
  for (const [persons, luggage, id] of [
    [10, 8, 15], [12, 6, 15], [12, 7, 18], [15, 6, 18], [16, 10, 9],
    [16, 11, undefined], [20, 6, 9], [20, 7, undefined], [20, 30, 10], [21, 30, 10],
    [22, 30, undefined], [23, 30, undefined], [24, 30, 10], [40, 30, 10], [41, 30, undefined],
    [21, 0, 9], [23, 0, 9], [25, 0, undefined], [40, 0, undefined], [40, 1, undefined],
  ]) {
    assert.equal(best(persons, luggage, false, expanded), id, `${persons} passengers, ${luggage} bags`);
  }
});
test('13 passengers with eight bags use the 23-seater when the 18-seater is unavailable', () => {
  assert.equal(best(13, 8), 9);
  const coach = vehicle(18, '18 Seater', 18, 8, 15, 36);
  assert.equal(best(13, 8, false, [...fleet, coach]), 18);
  assert.equal(best(13, 8, false, [...fleet, { ...coach, prices: {} }]), 9);
  assert.equal(best(13, 7), undefined);
});

test('unlisted vehicles remain visible when the supplied profiles have no match', () => {
  const result = annotateVehicles(fleet, { persons: 41, luggage: 0 });
  assert.equal(result.status, 'no_suitable_vehicle');
  assert.match(result.message, /contact the SMC team/);
  assert.equal(result.data.length, fleet.length);
  assert.ok(result.data.every(v => !v.recommendation));
});
test('wheelchair requests use accompanying passenger count and never select standard vehicles', () => {
  assert.equal(best(0, 0, true), 8);
  assert.equal(best(3, 0, true), 8);
  assert.equal(best(4, 0, true), 11);
  assert.equal(best(5, 0, true), 11);
  assert.equal(best(6, 0, true), undefined);
  assert.equal(best(3, 1, true), undefined);
  assert.equal(best(3, 0), 3);
});
test('inactive or unpriced preferred vehicles are never recommended', () => {
  const unavailable = fleet.map(v => v.id === 5 ? { ...v, status: 'inactive', isActive: false } : v);
  assert.equal(best(7, 6, false, unavailable), undefined);
  assert.equal(best(7, 6, false, fleet.map(v => v.id === 5 ? { ...v, prices: {} } : v)), undefined);
});
test('wheelchair flag is validated and remains optional for existing callers', () => {
  assert.deepEqual(parseRequirements({ persons: '2', luggage: '3' }).requirements, { persons: 2, luggage: 3 });
  assert.deepEqual(parseRequirements({ persons: '0', luggage: '0', wheelchair: 'true' }).details, []);
  assert.ok(parseRequirements({ persons: '0', luggage: '0' }).details.length);
  assert.ok(parseRequirements({ persons: '3', luggage: '0', wheelchair: 'yes' }).details.length);
});
