# Vehicle images

Both endpoints require the existing admin bearer token and return `{ "vehicle": ... }`.

| Method | Endpoint | Request |
| --- | --- | --- |
| POST | `/api/v1/vehicles/:id/image` | `multipart/form-data`, up to 10 files using repeated `images` fields |
| DELETE | `/api/v1/vehicles/:id/image` | Clears the gallery. No body required. |

JPEG, PNG, GIF and WebP files are accepted based on their file signatures. The maximum file size is 5 MiB (5,242,880 bytes); larger uploads return HTTP 413. Missing or invalid files return HTTP 400. Unknown vehicles return HTTP 404. The `/api/vehicles/:id/image` aliases also work.

Upload replaces the gallery in the order the files are sent. The legacy `image` field accepts one file. Fleet responses include `imageUrls` and use the first entry as the existing `imageUrl`. Files are saved in `VEHICLE_UPLOAD_DIR` and served under `/uploads/vehicles/`. Frontends should prepend the API origin to these paths. Replacing or clearing a gallery through the upload endpoint removes the previous managed files.

JSON fleet create and update requests can also supply `imageUrls` as an array of up to 10 HTTP(S) URLs. `PATCH` with an empty array clears the gallery. Existing `imageUrl` requests continue to set a single image.

```sh
curl -X POST https://YOUR_API_HOST/api/v1/vehicles/3/image \
  -H "Authorization: Bearer YOUR_ADMIN_TOKEN" \
  -F "images=@vehicle-front.jpg" \
  -F "images=@vehicle-interior.jpg"

curl -X DELETE https://YOUR_API_HOST/api/v1/vehicles/3/image \
  -H "Authorization: Bearer YOUR_ADMIN_TOKEN"
```

On the Hostinger server, create the directory with ownership assigned to the Node service user:

```sh
sudo install -d -m 0750 -o NODE_SERVICE_USER -g NODE_SERVICE_GROUP /var/lib/maxicab/uploads/vehicles
```

Set `VEHICLE_UPLOAD_DIR=/var/lib/maxicab/uploads/vehicles` and keep it persistent across releases. If Nginx proxies the API, allow the full batch and multipart overhead with `client_max_body_size 55m;` for the upload route and proxy `/uploads/vehicles/` to Node. Apply migration 039 before restarting the API. The migration preserves existing images as the first gallery entry.
