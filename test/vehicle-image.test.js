import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZuoAAAAASUVORK5CYII=', 'base64');

test('vehicle images upload, replace, serve and delete with authorization and limits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maxicab-images-'));
  const vehicle = { id: 1, imageUrl: null, imageUrls: [] };
  let failSave = false;
  let vehicleInUse = true;
  let deleted = false;
  const store = {
    async get(id) { return id === 1 && !deleted ? { ...vehicle } : null; },
    async deleteVehicle(id) {
      if (id !== 1 || deleted) { return null; }
      if (vehicleInUse) { throw Object.assign(new Error('Foreign key violation'), { code: '23503' }); }
      deleted = true;
      return vehicle.imageUrls;
    },
    async setVehicleImage(id, imageUrls) {
      assert.equal(id, 1);
      if (failSave) { throw new Error('Database failure'); }
      const previousImageUrls = vehicle.imageUrls;
      vehicle.imageUrls = imageUrls;
      vehicle.imageUrl = imageUrls[0] ?? null;
      return { vehicle: { ...vehicle }, previousImageUrls };
    },
  };
  const app = createApp({ vehicleStore: store, vehicleUploadDir: directory, adminApiKey: 'secret', logger: { info() {}, error() {} } });
  const upload = (buffer = png, field = 'image') => request(app).post('/api/v1/vehicles/1/image').set('Authorization', 'Bearer secret').attach(field, buffer, 'vehicle.png');
  try {
    await request(app).post('/api/v1/vehicles/1/image').attach('image', png, 'vehicle.png').expect(401);
    await request(app).delete('/api/v1/vehicles/1/image').expect(401);
    await request(app).post('/api/v1/vehicles/999/image').set('Authorization', 'Bearer secret').attach('image', png, 'vehicle.png').expect(404);
    await upload(Buffer.from('<svg></svg>')).expect(400);
    await upload(png, 'wrong').expect(400);
    await upload(Buffer.alloc(5 * 1024 * 1024 + 1)).expect(413);
    await request(app).post('/api/v1/vehicles/1/image').set('Authorization', 'Bearer secret').expect(400);
    assert.deepEqual(await readdir(directory), []);
    const first = (await upload().expect(200)).body.vehicle.imageUrl;
    assert.equal(vehicle.imageUrl, first);
    const served = await request(app).get(first).expect(200);
    assert.deepEqual(served.body, png);
    assert.equal(served.headers['cross-origin-resource-policy'], 'cross-origin');
    const uploadGallery = () => upload(png, 'images').attach('images', png, 'second.png');
    const { imageUrl: second, imageUrls } = (await uploadGallery().expect(200)).body.vehicle;
    assert.equal(imageUrls.length, 2);
    assert.equal(imageUrls[0], second);
    await request(app).get(imageUrls[1]).expect(200);
    assert.notEqual(second, first);
    await request(app).get(first).expect(404);
    assert.equal((await readdir(directory)).length, 2);
    failSave = true;
    await uploadGallery().expect(500);
    assert.equal(vehicle.imageUrl, second);
    assert.equal((await readdir(directory)).length, 2);
    failSave = false;
    await request(app).delete('/api/v1/vehicles/1/image').set('Authorization', 'Bearer secret').expect(200);
    assert.equal(vehicle.imageUrl, null);
    assert.deepEqual(await readdir(directory), []);
    await request(app).delete('/api/vehicles/1/image').set('Authorization', 'Bearer secret').expect(200);
    const outside = join(directory, 'unrelated.txt');
    await writeFile(outside, 'keep');
    vehicle.imageUrls = ['/uploads/vehicles/../unrelated.txt'];
    await request(app).delete('/api/v1/vehicles/1/image').set('Authorization', 'Bearer secret').expect(200);
    assert.deepEqual(await readdir(directory), ['unrelated.txt']);
    const gallery = (await uploadGallery().expect(200)).body.vehicle.imageUrls;
    await request(app).delete('/api/v1/vehicles/1').expect(401);
    const deleteVehicle = () => request(app).delete('/api/v1/vehicles/1').set('Authorization', 'Bearer secret');
    assert.equal((await deleteVehicle().expect(409)).body.error.code, 'VEHICLE_IN_USE');
    await request(app).get(gallery[0]).expect(200);
    vehicleInUse = false;
    await deleteVehicle().expect(204);
    await deleteVehicle().expect(404);
    await request(app).get('/api/v1/vehicles/1').expect(404);
    assert.deepEqual(await readdir(directory), ['unrelated.txt']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
