require('dotenv').config();

const path = require('path');
const Database = require('better-sqlite3');

const databasePath = process.env.DB_PATH || path.join(__dirname, 'data', 'app.db');
const db = new Database(databasePath);

db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

module.exports = db;
