'use strict';

require('dotenv').config();

const express = require('express');
const cors    = require('cors');
const path    = require('path');

const { initDb }         = require('./database');
const authRoutes         = require('./routes/auth');
const conversationRoutes = require('./routes/conversations');
const chatRoutes         = require('./routes/chat');
const adminRoutes        = require('./routes/admin');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ────────────────────────────────────────────────────────────────
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/auth',          authRoutes);
app.use('/conversations', conversationRoutes);
app.use('/chat',          chatRoutes);
app.use('/admin',         adminRoutes);

// ─── SPA catch-all ────────────────────────────────────────────────────────────
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'frontend', 'index.html'));
});

// ─── Boot ─────────────────────────────────────────────────────────────────────
(async () => {
  await initDb();           // initialise SQLite before accepting requests
  app.listen(PORT, () => {
    console.log(`  ✦ SOFTIA running at http://localhost:${PORT}\n`);
  });
})();
