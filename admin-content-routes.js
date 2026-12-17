const express = require('express');
const db = require('./db');
const { removeImage, saveImages, upload } = require('./uploads');

const router = express.Router();
const uploadFields = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'gallery', maxCount: 10 }
]);
const packageStatuses = new Set(['active', 'cancelled', 'sold_out', 'draft']);
const destinationStatuses = new Set(['active', 'draft']);
const packageTypes = new Set(['individual', 'couple', 'group', 'all']);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function text(value, field, maxLength, required) {
  if (typeof value !== 'string') {
    if (required) throw new HttpError(400, `${field} is required.`);
    return '';
  }
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (required && !cleaned) throw new HttpError(400, `${field} is required.`);
  if (cleaned.length > maxLength) throw new HttpError(400, `${field} is too long.`);
  return cleaned;
}

function slug(value) {
  const cleaned = text(value, 'Slug', 120, true).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleaned)) {
    throw new HttpError(400, 'Slug must contain lowercase letters, numbers, and hyphens only.');
  }
  return cleaned;
}

function integer(value, field, minimum, maximum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new HttpError(400, `${field} must be a whole number between ${minimum} and ${maximum}.`);
  }
  return number;
}

function rating(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 5) {
    throw new HttpError(400, 'Rating must be between 0 and 5.');
  }
  return number;
}

function booleanValue(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on';
}

function list(value, field) {
  if (value === undefined || value === null || value === '') return [];
  let items;
  if (Array.isArray(value)) items = value;
  else if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      items = Array.isArray(parsed) ? parsed : value.split(/\r?\n/);
    } catch (error) {
      items = value.split(/\r?\n/);
    }
  } else {
    throw new HttpError(400, `${field} must be a list of text values.`);
  }
  if (items.length > 100) throw new HttpError(400, `${field} cannot contain more than 100 lines.`);
  return items.map(item => text(String(item), field, 500, false)).filter(Boolean);
}

function ids(value, field) {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      throw new HttpError(400, `${field} must be a JSON array.`);
    }
  }
  if (!Array.isArray(parsed) || parsed.length > 100) {
    throw new HttpError(400, `${field} must be an array of IDs.`);
  }
  const normalized = parsed.map(id => integer(id, field, 1, Number.MAX_SAFE_INTEGER));
  if (new Set(normalized).size !== normalized.length) throw new HttpError(400, `${field} contains duplicate IDs.`);
  return normalized;
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    throw new Error('Stored package list data is invalid.');
  }
}

function serializeDestination(destination) {
  return { ...destination, featured: Boolean(destination.featured) };
}

function getDestination(id) {
  return db.prepare('SELECT * FROM destinations WHERE id = ?').get(id);
}

function getPackage(id) {
  const item = db.prepare(`
    SELECT p.*, d.name AS destination_name
    FROM packages p
    LEFT JOIN destinations d ON d.id = p.destination_id
    WHERE p.id = ?
  `).get(id);
  if (!item) return null;
  return {
    ...item,
    itinerary: parseJsonArray(item.itinerary),
    inclusions: parseJsonArray(item.inclusions),
    exclusions: parseJsonArray(item.exclusions),
    featured: Boolean(item.featured),
    gallery: db.prepare(`
      SELECT id, image, sort_order FROM package_images
      WHERE package_id = ? ORDER BY sort_order, id
    `).all(item.id)
  };
}

function packageFields(body, previous) {
  const destinationId = body.destination_id === '' || body.destination_id == null
    ? null
    : integer(body.destination_id, 'Destination', 1, Number.MAX_SAFE_INTEGER);
  if (destinationId && !getDestination(destinationId)) {
    throw new HttpError(400, 'Choose an existing destination.');
  }

  const type = text(body.type || 'all', 'Travel type', 20, true).toLowerCase();
  if (!packageTypes.has(type)) throw new HttpError(400, 'Choose a valid travel type.');
  const status = text(body.status || (previous && previous.status) || 'draft', 'Status', 20, true).toLowerCase();
  if (!packageStatuses.has(status)) throw new HttpError(400, 'Choose a valid package status.');
  const cancelReason = status === 'cancelled'
    ? text(body.cancel_reason || (previous && previous.cancel_reason) || '', 'Cancellation reason', 500, true)
    : '';

  return {
    title: text(body.title, 'Title', 160, true),
    slug: slug(body.slug),
    destination_id: destinationId,
    location: text(body.location || (previous && previous.location) || '', 'Location', 160, false),
    summary: text(body.summary || '', 'Summary', 500, false),
    description: text(body.description || '', 'Description', 10000, false),
    price: integer(body.price, 'Price', 0, 1000000000),
    days: integer(body.days, 'Days', 1, 365),
    type,
    itinerary: JSON.stringify(list(body.itinerary, 'Itinerary')),
    inclusions: JSON.stringify(list(body.inclusions, 'Inclusions')),
    exclusions: JSON.stringify(list(body.exclusions, 'Exclusions')),
    status,
    cancel_reason: cancelReason,
    featured: booleanValue(body.featured) ? 1 : 0,
    rating: rating(body.rating === '' || body.rating == null ? 0 : body.rating),
    sort_order: body.sort_order === '' || body.sort_order == null
      ? (previous ? previous.sort_order : Number.MAX_SAFE_INTEGER)
      : integer(body.sort_order, 'Sort order', 0, Number.MAX_SAFE_INTEGER)
  };
}

function destinationFields(body, previous) {
  const status = text(body.status || (previous && previous.status) || 'draft', 'Status', 20, true).toLowerCase();
  if (!destinationStatuses.has(status)) throw new HttpError(400, 'Choose a valid destination status.');
  return {
    name: text(body.name, 'Name', 120, true),
    slug: slug(body.slug),
    location: text(body.location || '', 'Location', 160, false),
    description: text(body.description || '', 'Description', 5000, false),
    featured: booleanValue(body.featured) ? 1 : 0,
    status,
    sort_order: body.sort_order === '' || body.sort_order == null
      ? (previous ? previous.sort_order : Number.MAX_SAFE_INTEGER)
      : integer(body.sort_order, 'Sort order', 0, Number.MAX_SAFE_INTEGER)
  };
}

function uploadedFiles(req, field) {
  return req.files && req.files[field] ? req.files[field] : [];
}

function listPackageRows(req) {
  const search = text(String(req.query.q || ''), 'Search', 120, false);
  const status = text(String(req.query.status || ''), 'Status', 20, false);
  if (status && !packageStatuses.has(status)) throw new HttpError(400, 'Choose a valid package status.');
  const term = `%${search}%`;
  const rows = db.prepare(`
    SELECT p.*, d.name AS destination_name
    FROM packages p LEFT JOIN destinations d ON d.id = p.destination_id
    WHERE (? = '' OR p.title LIKE ? OR p.slug LIKE ? OR p.location LIKE ?)
      AND (? = '' OR p.status = ?)
    ORDER BY p.sort_order, p.id
  `).all(search, term, term, term, status, status);
  return rows.map(row => getPackage(row.id));
}

router.get('/packages', (req, res, next) => {
  try {
    res.json(listPackageRows(req));
  } catch (error) {
    next(error);
  }
});

router.get('/packages/:id', (req, res, next) => {
  try {
    const id = integer(req.params.id, 'Package ID', 1, Number.MAX_SAFE_INTEGER);
    const item = getPackage(id);
    if (!item) return res.status(404).json({ error: 'Package not found.' });
    res.json(item);
  } catch (error) {
    next(error);
  }
});

router.post('/packages', uploadFields, asyncRoute(async (req, res) => {
  const fields = packageFields(req.body, null);
  const files = [...uploadedFiles(req, 'image'), ...uploadedFiles(req, 'gallery')];
  const saved = await saveImages(files);
  const mainImage = uploadedFiles(req, 'image').length ? saved[0] : '';
  const galleryImages = saved.slice(uploadedFiles(req, 'image').length);
  try {
    const result = db.transaction(() => {
      const order = fields.sort_order === Number.MAX_SAFE_INTEGER
        ? db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS value FROM packages').get().value
        : fields.sort_order;
      const insert = db.prepare(`
        INSERT INTO packages
          (title, slug, destination_id, location, summary, description, price, days, type,
           itinerary, inclusions, exclusions, image, status, cancel_reason, featured,
           rating, sort_order, created_at)
        VALUES
          (@title, @slug, @destination_id, @location, @summary, @description, @price, @days, @type,
           @itinerary, @inclusions, @exclusions, @image, @status, @cancel_reason, @featured,
           @rating, @sort_order, @created_at)
      `).run({ ...fields, image: mainImage, sort_order: order, created_at: new Date().toISOString() });
      const packageId = Number(insert.lastInsertRowid);
      const insertImage = db.prepare(`
        INSERT INTO package_images (package_id, image, sort_order, created_at)
        VALUES (?, ?, ?, ?)
      `);
      galleryImages.forEach((image, index) => insertImage.run(packageId, image, index, new Date().toISOString()));
      return packageId;
    })();
    res.status(201).json(getPackage(result));
  } catch (error) {
    saved.forEach(removeImage);
    throw error;
  }
}));

router.put('/packages/:id', uploadFields, asyncRoute(async (req, res) => {
  const id = integer(req.params.id, 'Package ID', 1, Number.MAX_SAFE_INTEGER);
  const previous = getPackage(id);
  if (!previous) throw new HttpError(404, 'Package not found.');
  const fields = packageFields(req.body, previous);
  const removeGalleryIds = req.body.removeGalleryIds
    ? ids(req.body.removeGalleryIds, 'Gallery IDs')
    : [];
  const removedGallery = removeGalleryIds.length
    ? db.prepare(`SELECT id, image FROM package_images WHERE package_id = ? AND id IN (${removeGalleryIds.map(() => '?').join(',')})`)
      .all(id, ...removeGalleryIds)
    : [];
  if (removedGallery.length !== removeGalleryIds.length) {
    throw new HttpError(400, 'One or more selected gallery images do not belong to this package.');
  }

  const newFiles = [...uploadedFiles(req, 'image'), ...uploadedFiles(req, 'gallery')];
  const saved = await saveImages(newFiles);
  const mainImage = uploadedFiles(req, 'image').length ? saved[0] : previous.image;
  const newGallery = saved.slice(uploadedFiles(req, 'image').length);
  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE packages SET
          title = @title, slug = @slug, destination_id = @destination_id, location = @location,
          summary = @summary, description = @description, price = @price, days = @days,
          type = @type, itinerary = @itinerary, inclusions = @inclusions,
          exclusions = @exclusions, image = @image, status = @status,
          cancel_reason = @cancel_reason, featured = @featured, rating = @rating,
          sort_order = @sort_order
        WHERE id = @id
      `).run({ ...fields, image: mainImage, id });
      if (removeGalleryIds.length) {
        db.prepare(`DELETE FROM package_images WHERE package_id = ? AND id IN (${removeGalleryIds.map(() => '?').join(',')})`)
          .run(id, ...removeGalleryIds);
      }
      const insertImage = db.prepare(`
        INSERT INTO package_images (package_id, image, sort_order, created_at)
        VALUES (?, ?, ?, ?)
      `);
      const currentCount = db.prepare('SELECT COUNT(*) AS count FROM package_images WHERE package_id = ?').get(id).count;
      newGallery.forEach((image, index) => insertImage.run(id, image, currentCount + index, new Date().toISOString()));
    })();
  } catch (error) {
    saved.forEach(removeImage);
    throw error;
  }

  if (mainImage !== previous.image) removeImage(previous.image);
  removedGallery.forEach(item => removeImage(item.image));
  res.json(getPackage(id));
}));

router.patch('/packages/reorder', (req, res, next) => {
  try {
    const orderedIds = ids(req.body.ids, 'Package order');
    const existing = db.prepare('SELECT id FROM packages ORDER BY id').all().map(row => row.id);
    if (orderedIds.length !== existing.length || existing.some(id => !orderedIds.includes(id))) {
      throw new HttpError(400, 'Package order must include every package exactly once.');
    }
    db.transaction(() => {
      const update = db.prepare('UPDATE packages SET sort_order = ? WHERE id = ?');
      orderedIds.forEach((id, index) => update.run(index, id));
    })();
    res.json({ message: 'Package order saved.' });
  } catch (error) {
    next(error);
  }
});

router.patch('/packages/:id/status', (req, res, next) => {
  try {
    const id = integer(req.params.id, 'Package ID', 1, Number.MAX_SAFE_INTEGER);
    const previous = getPackage(id);
    if (!previous) return res.status(404).json({ error: 'Package not found.' });
    const status = text(req.body.status, 'Status', 20, true).toLowerCase();
    if (!packageStatuses.has(status)) throw new HttpError(400, 'Choose a valid package status.');
    const cancelReason = status === 'cancelled'
      ? text(req.body.cancel_reason || '', 'Cancellation reason', 500, true)
      : '';
    db.prepare('UPDATE packages SET status = ?, cancel_reason = ? WHERE id = ?')
      .run(status, cancelReason, id);
    res.json(getPackage(id));
  } catch (error) {
    next(error);
  }
});

router.post('/packages/:id/cancel', (req, res, next) => {
  try {
    const id = integer(req.params.id, 'Package ID', 1, Number.MAX_SAFE_INTEGER);
    if (!getPackage(id)) return res.status(404).json({ error: 'Package not found.' });
    const reason = text(req.body.reason || '', 'Cancellation reason', 500, true);
    db.prepare("UPDATE packages SET status = 'cancelled', cancel_reason = ? WHERE id = ?").run(reason, id);
    res.json(getPackage(id));
  } catch (error) {
    next(error);
  }
});

router.patch('/packages/:id/gallery/reorder', (req, res, next) => {
  try {
    const id = integer(req.params.id, 'Package ID', 1, Number.MAX_SAFE_INTEGER);
    if (!getPackage(id)) return res.status(404).json({ error: 'Package not found.' });
    const orderedIds = ids(req.body.ids, 'Gallery order');
    const existing = db.prepare('SELECT id FROM package_images WHERE package_id = ? ORDER BY id').all(id).map(row => row.id);
    if (orderedIds.length !== existing.length || existing.some(imageId => !orderedIds.includes(imageId))) {
      throw new HttpError(400, 'Gallery order must include every image exactly once.');
    }
    db.transaction(() => {
      const update = db.prepare('UPDATE package_images SET sort_order = ? WHERE package_id = ? AND id = ?');
      orderedIds.forEach((imageId, index) => update.run(index, id, imageId));
    })();
    res.json({ message: 'Gallery order saved.' });
  } catch (error) {
    next(error);
  }
});

router.delete('/packages/:id', (req, res, next) => {
  try {
    const id = integer(req.params.id, 'Package ID', 1, Number.MAX_SAFE_INTEGER);
    const previous = getPackage(id);
    if (!previous) return res.status(404).json({ error: 'Package not found.' });
    db.prepare('DELETE FROM packages WHERE id = ?').run(id);
    removeImage(previous.image);
    previous.gallery.forEach(item => removeImage(item.image));
    res.json({ message: 'Package deleted.' });
  } catch (error) {
    next(error);
  }
});

router.get('/destinations', (req, res, next) => {
  try {
    const search = text(String(req.query.q || ''), 'Search', 120, false);
    const status = text(String(req.query.status || ''), 'Status', 20, false);
    if (status && !destinationStatuses.has(status)) throw new HttpError(400, 'Choose a valid destination status.');
    const term = `%${search}%`;
    const rows = db.prepare(`
      SELECT * FROM destinations
      WHERE (? = '' OR name LIKE ? OR slug LIKE ? OR location LIKE ?)
        AND (? = '' OR status = ?)
      ORDER BY sort_order, id
    `).all(search, term, term, term, status, status);
    res.json(rows.map(serializeDestination));
  } catch (error) {
    next(error);
  }
});

router.get('/destinations/:id', (req, res, next) => {
  try {
    const id = integer(req.params.id, 'Destination ID', 1, Number.MAX_SAFE_INTEGER);
    const item = getDestination(id);
    if (!item) return res.status(404).json({ error: 'Destination not found.' });
    res.json(serializeDestination(item));
  } catch (error) {
    next(error);
  }
});

router.post('/destinations', uploadFields, asyncRoute(async (req, res) => {
  const fields = destinationFields(req.body, null);
  const image = (await saveImages(uploadedFiles(req, 'image')))[0] || '';
  try {
    const order = fields.sort_order === Number.MAX_SAFE_INTEGER
      ? db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS value FROM destinations').get().value
      : fields.sort_order;
    const result = db.prepare(`
      INSERT INTO destinations (name, slug, location, image, description, featured, status, sort_order, created_at)
      VALUES (@name, @slug, @location, @image, @description, @featured, @status, @sort_order, @created_at)
    `).run({ ...fields, image, sort_order: order, created_at: new Date().toISOString() });
    res.status(201).json(serializeDestination(getDestination(Number(result.lastInsertRowid))));
  } catch (error) {
    removeImage(image);
    throw error;
  }
}));

router.put('/destinations/:id', uploadFields, asyncRoute(async (req, res) => {
  const id = integer(req.params.id, 'Destination ID', 1, Number.MAX_SAFE_INTEGER);
  const previous = getDestination(id);
  if (!previous) throw new HttpError(404, 'Destination not found.');
  const fields = destinationFields(req.body, previous);
  const image = (await saveImages(uploadedFiles(req, 'image')))[0] || previous.image;
  try {
    db.prepare(`
      UPDATE destinations SET name = @name, slug = @slug, location = @location,
        image = @image, description = @description, featured = @featured,
        status = @status, sort_order = @sort_order
      WHERE id = @id
    `).run({ ...fields, image, id });
  } catch (error) {
    if (image !== previous.image) removeImage(image);
    throw error;
  }
  if (image !== previous.image) removeImage(previous.image);
  res.json(serializeDestination(getDestination(id)));
}));

router.delete('/destinations/:id', (req, res, next) => {
  try {
    const id = integer(req.params.id, 'Destination ID', 1, Number.MAX_SAFE_INTEGER);
    const previous = getDestination(id);
    if (!previous) return res.status(404).json({ error: 'Destination not found.' });
    db.prepare('DELETE FROM destinations WHERE id = ?').run(id);
    removeImage(previous.image);
    res.json({ message: 'Destination deleted.' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
