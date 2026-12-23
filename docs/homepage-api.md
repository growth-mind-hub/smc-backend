# Homepage vehicle API

Use GET /api/vehicles initially, then GET /api/vehicles?persons=5&luggage=4 when the user submits counts. GET /api/vehicles/recommend?persons=5&luggage=4 returns the same structure but requires both counts. All URLs also work under /api/v1.

The response contains success, requirements and data. Vehicle lists are returned only in data. Each vehicle keeps its names, capacities, images, types, prices and catalog IDs, plus a single boolean recommendation field. There are no recommended/alternatives arrays, recommendation summary objects, suitability flags or reason fields.

GET /api/vehicles returns active and inactive vehicles, including their status and isActive fields. GET /api/vehicles/recommend returns active vehicles only. Only active vehicles with a current price can be recommended. Without counts, every recommendation flag is false. If no vehicle fits the requested counts, every flag is false and the response includes `status: "no_suitable_vehicle"` and a support message.

Standard recommendations use [the SMC JSON policy](../src/modules/recommendations/smc_vehicle_recommendation.json). Both requested counts must fit the same configuration. Minimum recommended counts are guidance. Among vehicles with a fitting configuration, the ranking uses the smallest overall seating capacity, then the smallest luggage capacity that fits, then policy priority.

| Fleet | Maximum passengers | Maximum bags |
| --- | --- | --- |
| Mercedes E Class | 2 | 2 |
| Toyota Alphard / Vellfire | 3 | 3 |
| Mercedes V-Class (New) | 7 | 7 |
| Toyota Hiace 13 seater Minibus, seats configuration | 13 | 0 |
| Toyota Hiace 13 seater Minibus, luggage configuration | 9 | 9 |

Both Hiace configurations resolve to the same catalog vehicle. Vehicles outside the SMC policy still appear in the catalog. The policy applies to recommendation selection.

Larger vehicles use the following maximum passenger and luggage pairs. Each pair describes one configuration.

| Fleet | Maximum passenger and luggage pairs |
| --- | --- |
| 15 Seater | 10 passengers with 8 bags, 12 with 6, or 15 with 0 |
| 18 Seater | 13 passengers with 8 bags, 15 with 6, or 18 with 0 |
| 23 Seater Coaches | 16 passengers with 10 bags, 20 with 6, or 23 with 0 |
| 40 Seater Coaches | 21 passengers with 30 bags, or 40 with 0 |

The 15- and 18-seater profiles apply when active, priced catalog entries named `15 Seater` and `18 Seater` are available. The 23-seater uses the lower end of each handwritten luggage range. The overwritten 40-seater row is pending confirmation.

For wheelchair transport, send `wheelchair=true` alongside persons and luggage. Only vehicles with wheelchairCapacity > 0 are eligible; standard requests exclude wheelchair vehicles. The 7-seater wheelchair vehicle carries up to 3 accompanying passengers plus one wheelchair user; the 9-seater carries up to 5 accompanying passengers plus one wheelchair user. On wheelchair requests persons counts accompanying passengers, excluding the wheelchair user, and may be zero. This request flag supports one wheelchair user. Wheelchair bag limits are unconfirmed (null), so requests with luggage cannot recommend these vehicles until capacity is configured. The API does not infer wheelchair transport from passenger count.

Example: `/api/v1/vehicles/recommend?persons=3&luggage=0&wheelchair=true`. Existing callers that omit wheelchair continue to request standard transport. Response cards include recommendationPriority, passengerCapacityWithLuggage and wheelchairCapacity.

Persons must be 1?100 and luggage 0?100. Incomplete, invalid or unknown parameters return 400. React renders data and shows a badge where vehicle.recommendation is true; customers may still choose another vehicle. The boolean means best fit, not whether other vehicles are suitable. Send the chosen service price's catalogId with future booking details.

Response cards show the catalog capacities stored in PostgreSQL. Wheelchair recommendations use those stored capacities. Active status controls catalog visibility.

Example (abbreviated vehicle fields):

~~~json
{
  "success": true,
  "requirements": { "persons": 5, "luggage": 4 },
  "data": [
    { "id": 1, "name": "Mercedes E Class", "recommendation": false },
    { "id": 5, "name": "Mercedes V-Class (New)", "recommendation": true }
  ]
}
~~~

The actual data array includes full vehicle/price fields.
