require('dotenv').config();

const fs = require('fs');
const path = require('path');
const db = require('../db');

const dataDirectory = path.join(__dirname, '..', 'data');
const packagesPath = path.join(dataDirectory, 'packages.json');
const destinationsPath = path.join(dataDirectory, 'destinations.json');

const schema = `
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS destinations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    location TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS packages (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    destination_id INTEGER REFERENCES destinations(id) ON DELETE SET NULL,
    location TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL CHECK (price >= 0),
    days INTEGER NOT NULL CHECK (days > 0),
    type TEXT NOT NULL DEFAULT 'all' CHECK (type IN ('individual', 'couple', 'group', 'all')),
    itinerary TEXT NOT NULL DEFAULT '[]',
    inclusions TEXT NOT NULL DEFAULT '[]',
    exclusions TEXT NOT NULL DEFAULT '[]',
    image TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled', 'sold_out', 'draft')),
    cancel_reason TEXT NOT NULL DEFAULT '',
    featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
    rating REAL NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS package_images (
    id INTEGER PRIMARY KEY,
    package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
    image TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL,
    travel_date TEXT NOT NULL,
    people INTEGER NOT NULL CHECK (people > 0),
    tour_type TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL CHECK (total >= 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'paid', 'cancelled')),
    admin_notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mpesa_transactions (
    id INTEGER PRIMARY KEY,
    booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    checkout_request_id TEXT UNIQUE,
    merchant_request_id TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount >= 0),
    status TEXT NOT NULL DEFAULT 'initiating' CHECK (status IN ('initiating', 'pending', 'paid', 'failed')),
    result_code INTEGER,
    result_desc TEXT NOT NULL DEFAULT '',
    mpesa_receipt_number TEXT NOT NULL DEFAULT '',
    raw_callback TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_packages_status_sort ON packages(status, sort_order);
  CREATE INDEX IF NOT EXISTS idx_bookings_status_created ON bookings(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_read_created ON messages(is_read, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_mpesa_booking_created ON mpesa_transactions(booking_id, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_mpesa_active_booking ON mpesa_transactions(booking_id)
    WHERE status IN ('initiating', 'pending');
`;

function readArray(filePath) {
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(parsed)) {
    throw new TypeError(`${path.basename(filePath)} must contain a JSON array.`);
  }
  return parsed;
}

function normalizeType(type) {
  const allowed = ['individual', 'couple', 'group'];
  const values = Array.isArray(type) ? type.map(value => String(value).toLowerCase()) : [];
  if (allowed.every(value => values.includes(value))) return 'all';
  return values.length === 1 && allowed.includes(values[0]) ? values[0] : 'all';
}

function findDestinationId(location, destinations) {
  const text = String(location || '').toLowerCase();
  const destination = destinations.find(item => {
    const name = String(item.name || '').toLowerCase();
    return name && (text === name || text.startsWith(`${name},`) || text.startsWith(`${name} `) || text.startsWith(`${name} &`));
  });
  return destination ? destination.id : null;
}

function seedSetting(key, value) {
  db.prepare(`
    INSERT OR IGNORE INTO settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `).run(key, String(value), new Date().toISOString());
}

db.exec(schema);

const packageColumns = db.prepare('PRAGMA table_info(packages)').all();
if (!packageColumns.some(column => column.name === 'location')) {
  db.exec("ALTER TABLE packages ADD COLUMN location TEXT NOT NULL DEFAULT ''");
  if (fs.existsSync(packagesPath)) {
    const legacyPackages = readArray(packagesPath);
    const updateLocation = db.prepare('UPDATE packages SET location = ? WHERE slug = ?');
    db.transaction(() => {
      legacyPackages.forEach(item => updateLocation.run(String(item.location || ''), String(item.slug || '')));
    })();
  }
}
const bookingColumns = db.prepare('PRAGMA table_info(bookings)').all();

if (!bookingColumns.some(column => column.name === 'payment_review_required')) {
  db.exec(`
    ALTER TABLE bookings
    ADD COLUMN payment_review_required INTEGER NOT NULL DEFAULT 0
    CHECK (payment_review_required IN (0, 1))
  `);
}

const imported = db.prepare("SELECT value FROM settings WHERE key = 'legacy_json_imported'").get();
if (imported) {
  console.log('Database schema is ready; legacy JSON data was already imported.');
  db.close();
  process.exit(0);
}

const legacyDestinations = readArray(destinationsPath);
const legacyPackages = readArray(packagesPath);

const importLegacyData = db.transaction(() => {
  const insertDestination = db.prepare(`
    INSERT INTO destinations
      (name, slug, location, image, description, featured, status, sort_order, created_at)
    VALUES
      (@name, @slug, @location, @image, @description, @featured, 'active', @sort_order, @created_at)
  `);
  const insertedDestinations = legacyDestinations.map((destination, index) => {
    const result = insertDestination.run({
      name: String(destination.name || '').trim(),
      slug: String(destination.slug || '').trim(),
      location: String(destination.location || '').trim(),
      image: String(destination.image || '').trim(),
      description: String(destination.description || '').trim(),
      featured: destination.featured ? 1 : 0,
      sort_order: index,
      created_at: new Date().toISOString()
    });
    return { ...destination, id: Number(result.lastInsertRowid) };
  });

  const insertPackage = db.prepare(`
    INSERT INTO packages
      (title, slug, destination_id, location, summary, description, price, days, type, itinerary,
       inclusions, exclusions, image, status, featured, rating, sort_order, created_at)
    VALUES
      (@title, @slug, @destination_id, @location, @summary, @description, @price, @days, @type, @itinerary,
       @inclusions, @exclusions, @image, 'active', @featured, @rating, @sort_order, @created_at)
  `);
  const insertPackageImage = db.prepare(`
    INSERT INTO package_images (package_id, image, sort_order, created_at)
    VALUES (?, ?, ?, ?)
  `);

  legacyPackages.forEach((item, index) => {
    const description = String(item.description || '').trim();
    const result = insertPackage.run({
      title: String(item.title || '').trim(),
      slug: String(item.slug || '').trim(),
      destination_id: findDestinationId(item.location, insertedDestinations),
      location: String(item.location || '').trim(),
      summary: description.slice(0, 240),
      description,
      price: Number(item.price),
      days: Number(item.days),
      type: normalizeType(item.type),
      itinerary: JSON.stringify(Array.isArray(item.itinerary) ? item.itinerary : []),
      inclusions: JSON.stringify(Array.isArray(item.inclusions) ? item.inclusions : []),
      exclusions: JSON.stringify(Array.isArray(item.exclusions) ? item.exclusions : []),
      image: String(item.image || '').trim(),
      featured: item.featured ? 1 : 0,
      rating: Number(item.rating) || 0,
      sort_order: index,
      created_at: new Date().toISOString()
    });
    (Array.isArray(item.gallery) ? item.gallery : []).forEach((image, imageIndex) => {
      insertPackageImage.run(Number(result.lastInsertRowid), String(image), imageIndex, new Date().toISOString());
    });
  });

  const defaults = {
    company_name: 'Maverick Link Tours and Travel',
    tagline: 'Beyond Destinations, Into Experiences.',
    whatsapp_number: process.env.WHATSAPP_NUMBER || '254793830217',
    contact_email: process.env.CONTACT_EMAIL || 'mavericklinktoursandtravel@gmail.com',
    contact_phone: process.env.CONTACT_PHONE || '0793 830217',
    instagram_url: '',
    facebook_url: '',
    linkedin_url: '',
    hero_image: '',
    group_discount_percent: '10',
    about_text: ''
  };
  Object.entries(defaults).forEach(([key, value]) => seedSetting(key, value));
  seedSetting('legacy_json_imported', new Date().toISOString());
});

try {
  importLegacyData();
  console.log(`Database migration complete: ${legacyDestinations.length} destinations and ${legacyPackages.length} packages imported.`);
} catch (error) {
  console.error('Database migration failed:', error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
