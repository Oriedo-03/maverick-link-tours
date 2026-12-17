require('dotenv').config();

const express = require('express');
const path = require('path');
const helmet = require('helmet');
const {
  csrfProtection,
  sessionMiddleware
} = require('./admin-auth');
const { adminRouter, apiRouter: adminApiRouter } = require('./admin-auth-routes');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'", 'data:', 'https:'],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
    }
  }
}));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(sessionMiddleware);
app.use(csrfProtection);
app.use('/admin', adminRouter);
app.use('/api/admin', adminApiRouter);
app.use('/api', require('./public-api'));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use(express.static(path.join(__dirname, 'public')));

app.use((error, req, res, next) => {
  if (error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Each image must be no larger than 5 MB.' });
  }
  if (error.name === 'MulterError') {
    return res.status(400).json({ error: 'The image upload is invalid or contains too many files.' });
  }
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return res.status(409).json({ error: 'A record with that slug or reference already exists.' });
  }
  if (error.status && error.status < 500) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error('Request failed:', error);
  res.status(500).json({ error: 'Something went wrong. Please try again later.' });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Tours and Travel is running at http://localhost:${PORT}`));
}

module.exports = app;
