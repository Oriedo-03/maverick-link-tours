const crypto = require('crypto');
const path = require('path');
const session = require('express-session');
const db = require('./db');

const isProduction = process.env.NODE_ENV === 'production';
const sessionSecret = process.env.SESSION_SECRET || 'local-development-secret-change-before-deploy';

if (isProduction && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  throw new Error('Set SESSION_SECRET to a random value of at least 32 characters in production.');
}

class SQLiteSessionStore extends session.Store {
  constructor() {
    super();
    this.getStatement = db.prepare('SELECT data, expires_at FROM sessions WHERE sid = ?');
    this.setStatement = db.prepare(`
      INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
    `);
    this.deleteStatement = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.deleteExpiredStatement = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  }

  get(sid, callback) {
    try {
      const row = this.getStatement.get(sid);
      if (!row) return callback(null, null);
      if (row.expires_at <= Date.now()) {
        this.deleteStatement.run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.data));
    } catch (error) {
      callback(error);
    }
  }

  set(sid, value, callback) {
    try {
      const expiration = value.cookie && value.cookie.expires
        ? new Date(value.cookie.expires).getTime()
        : Date.now() + 12 * 60 * 60 * 1000;
      this.deleteExpiredStatement.run(Date.now());
      this.setStatement.run(sid, JSON.stringify(value), expiration);
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  destroy(sid, callback) {
    try {
      this.deleteStatement.run(sid);
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  touch(sid, value, callback) {
    this.set(sid, value, callback);
  }
}

const sessionMiddleware = session({
  name: 'maverick.sid',
  secret: sessionSecret,
  store: new SQLiteSessionStore(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    maxAge: 12 * 60 * 60 * 1000
  }
});

function csrfToken(req) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
}

function csrfProtection(req, res, next) {
  const isAdminPath = req.path.startsWith('/admin') || req.path.startsWith('/api/admin');
  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
  if (!isAdminPath || !isMutation) return next();

  const expected = req.session && req.session.csrfToken;
  const submitted = req.get('x-csrf-token') || (req.body && req.body._csrf);
  if (!expected || typeof submitted !== 'string') {
    return res.status(403).json({ error: 'CSRF token is missing or invalid.' });
  }

  const expectedBuffer = Buffer.from(expected);
  const submittedBuffer = Buffer.from(submitted);
  if (expectedBuffer.length !== submittedBuffer.length ||
      !crypto.timingSafeEqual(expectedBuffer, submittedBuffer)) {
    return res.status(403).json({ error: 'CSRF token is missing or invalid.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  const adminId = req.session && req.session.adminId;
  if (!adminId) return res.status(401).json({ error: 'Authentication required.' });
  try {
    const admin = db.prepare('SELECT id, email FROM admins WHERE id = ?').get(adminId);
    if (!admin) {
      return req.session.destroy(() => res.status(401).json({ error: 'Authentication required.' }));
    }
    req.admin = admin;
    next();
  } catch (error) {
    next(error);
  }
}

function requireAdminPage(req, res, next) {
  if (!req.session || !req.session.adminId) return res.redirect('/admin/login');
  requireAdmin(req, res, next);
}

module.exports = {
  csrfProtection,
  csrfToken,
  requireAdmin,
  requireAdminPage,
  sessionMiddleware,
  adminDirectory: path.join(__dirname, 'public', 'admin')
};
