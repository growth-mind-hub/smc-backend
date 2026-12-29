# Homepage vehicle API

Use GET /api/vehicles initially, then GET /api/vehicles?persons=5&luggage=4 when the user submits counts. GET /api/vehicles/recommend?persons=5&luggage=4 returns the same structure but requires both counts. All URLs also work under /api/v1.

The response contains success, requirements and data. Vehicle lists are returned only in data. Each vehicle keeps its names, capacities, images, types, prices and catalog IDs, plus a single boolean recommendation field. There are no recommended/alternatives arrays, recommendation summary objects, suitability flags or reason fields.

GET /api/vehicles returns active and inactive vehicles, including their status and isActive fields. GET /api/vehicles/recommend returns active vehicles only. Only active vehicles with a current price can be recommended. Without counts, every recommendation flag is false. If no vehicle fits the requested counts, every flag is false and the response includes `status: "no_suitable_vehicle"` and a support message.

Standard recommendations use the inclusive passenger and bag ranges in [the SMC JSON policy](../src/modules/recommendations/smc_vehicle_recommendation.json). Both counts must match the same row. A single value such as 30 bags matches exactly that count. Requests without a matching row or an active, priced catalog entry for that row return no_suitable_vehicle.

For example, 5 passengers and 5 bags match V-Class. With 7 bags, 1 to 7 passengers match Vito/Viano. With 30 bags, the 40-seater matches 1?21 or 24?40 passengers. The 15- and 18-seater rules require active, priced catalog entries named 15 Seater and 18 Seater.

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
