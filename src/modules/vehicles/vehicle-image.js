import multer from 'multer';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sendError } from '../../middleware/errors.js';
import { maxVehicleImages } from './vehicle.validation.js';

const prefix = '/uploads/vehicles/';
function imageExtension(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) { return 'png'; }
  if (buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) { return 'jpg'; }
  if (['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString())) { return 'gif'; }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') { return 'webp'; }
  return null;
}

export function vehicleImageHandlers({ vehicleStore, vehicleUploadDir, logger = console }) {
  const directory = resolve(vehicleUploadDir);
  const parse = multer({ storage: multer.memoryStorage(), limits: {
    fileSize: 5 * 1024 * 1024, files: maxVehicleImages, fields: 0, parts: maxVehicleImages + 1,
  } }).fields([{ name: 'images', maxCount: maxVehicleImages }, { name: 'image', maxCount: 1 }]);
  const removeFile = async imageUrl => {
    if (typeof imageUrl !== 'string' || !imageUrl.startsWith(prefix)) { return; }
    const filename = imageUrl.slice(prefix.length);
    if (!/^[0-9a-f-]{36}\.(jpg|png|gif|webp)$/.test(filename)) { return; }
    try { await unlink(resolve(directory, filename)); }
    catch (err) { if (err.code !== 'ENOENT') { throw err; } }
  };
  const cleanup = async urls => {
    for (const url of urls) {
      try { await removeFile(url); }
      catch (err) { logger.error(JSON.stringify({ event: 'vehicle_image_cleanup_failed', code: err.code })); }
    }
  };
  return {
    cleanup,
    checkVehicle: async (req, res, next) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1 || id > 2147483647 || !await vehicleStore.get(id)) {
        return sendError(req, res, 404, 'NOT_FOUND', 'Vehicle not found.');
      }
      req.vehicleId = id;
      next();
    },
    upload: (req, res, next) => parse(req, res, err => {
      if (!err) { return next(); }
      if (err.code === 'LIMIT_FILE_SIZE') { return sendError(req, res, 413, 'PAYLOAD_TOO_LARGE', 'Image must be at most 5 MB.'); }
      return sendError(req, res, 400, 'INVALID_UPLOAD', `Send up to ${maxVehicleImages} files using the images field.`);
    }),
    save: async (req, res) => {
      if (req.files?.image && req.files.images) {
        return sendError(req, res, 400, 'INVALID_UPLOAD', 'Send files using either images or image.');
      }
      const files = req.files?.images ?? req.files?.image ?? [];
      const extensions = files.map(file => imageExtension(file.buffer));
      if (!files.length || extensions.some(extension => !extension)) {
        return sendError(req, res, 400, 'INVALID_IMAGE', 'Send JPEG, PNG, GIF or WebP files using the images field.');
      }
      await mkdir(directory, { recursive: true });
      const imageUrls = [];
      let result;
      try {
        for (const [index, file] of files.entries()) {
          const filename = randomUUID() + '.' + extensions[index];
          imageUrls.push(prefix + filename);
          await writeFile(resolve(directory, filename), file.buffer, { flag: 'wx', mode: 0o640 });
        }
        result = await vehicleStore.setVehicleImage(req.vehicleId, imageUrls);
      } catch (err) {
        await cleanup(imageUrls);
        throw err;
      }
      if (!result) {
        await cleanup(imageUrls);
        return sendError(req, res, 404, 'NOT_FOUND', 'Vehicle not found.');
      }
      await cleanup(result.previousImageUrls);
      return res.json({ vehicle: result.vehicle });
    },
    remove: async (req, res) => {
      const result = await vehicleStore.setVehicleImage(req.vehicleId, []);
      if (!result) { return sendError(req, res, 404, 'NOT_FOUND', 'Vehicle not found.'); }
      await cleanup(result.previousImageUrls);
      return res.json({ vehicle: result.vehicle });
    },
  };
}
