const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('./db');
const { csrfToken, requireAdmin, requireAdminPage, adminDirectory } = require('./admin-auth');

const adminRouter = express.Router();
const apiRouter = express.Router();
const loginPath = path.join(adminDirectory, 'login.html');
const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' }
});

adminRouter.get('/login', (req, res, next) => {
  try {
    const html = fs.readFileSync(loginPath, 'utf8');
    res.type('html').send(html.replace('__CSRF_TOKEN__', csrfToken(req)));
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/login', loginRateLimit, async (req, res, next) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length > 200) {
    return res.redirect('/admin/login?error=1');
  }

  try {
    const admin = db.prepare('SELECT id, email, password_hash FROM admins WHERE email = ?').get(email);
    const passwordMatches = admin && await bcrypt.compare(password, admin.password_hash);
    if (!passwordMatches) return res.redirect('/admin/login?error=1');

    req.session.regenerate(error => {
      if (error) return next(error);
      req.session.adminId = admin.id;
      req.session.csrfToken = csrfToken(req);
      req.session.save(saveError => {
        if (saveError) return next(saveError);
        res.redirect('/admin');
      });
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/', requireAdminPage, (req, res, next) => {
  res.sendFile(path.join(adminDirectory, 'index.html'), error => {
    if (error) next(error);
  });
});

adminRouter.post('/logout', requireAdmin, (req, res, next) => {
  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie('maverick.sid', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/'
    });
    res.redirect('/admin/login');
  });
});

adminRouter.use(requireAdmin, express.static(adminDirectory, { index: false }));

apiRouter.use(requireAdmin);
apiRouter.get('/session', (req, res) => {
  res.json({ admin: req.admin, csrfToken: csrfToken(req) });
});
apiRouter.use(require('./admin-content-routes'));
apiRouter.use(require('./admin-operations-routes'));

module.exports = { adminRouter, apiRouter, loginRateLimit };
