'use strict';

const express = require('express');
const db = require('../database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);

// ─── List conversations ────────────────────────────────────────────────────────
router.get('/', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM conversations WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user.userId);
  res.json(rows);
});

// ─── Create conversation ───────────────────────────────────────────────────────
router.post('/', (req, res) => {
  const { chatbot_name, personality_prompt } = req.body;

  if (!chatbot_name || !personality_prompt) {
    return res.status(400).json({ error: 'Chatbot name and personality prompt are required' });
  }
  if (typeof chatbot_name !== 'string' || typeof personality_prompt !== 'string') {
    return res.status(400).json({ error: 'Invalid input types' });
  }
  if (chatbot_name.length > 100) {
    return res.status(400).json({ error: 'Chatbot name must be under 100 characters' });
  }
  if (personality_prompt.length > 2000) {
    return res.status(400).json({ error: 'Personality prompt must be under 2000 characters' });
  }

  const result = db
    .prepare('INSERT INTO conversations (user_id, chatbot_name, personality_prompt) VALUES (?, ?, ?)')
    .run(req.user.userId, chatbot_name.trim(), personality_prompt.trim());

  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(conv);
});

// ─── Delete conversation ───────────────────────────────────────────────────────
router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });

  const conv = db
    .prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?')
    .get(id, req.user.userId);

  if (!conv) return res.status(404).json({ error: 'Conversation not found' });

  db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  res.json({ success: true });
});

// ─── Get messages for a conversation ──────────────────────────────────────────
router.get('/:id/messages', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });

  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
    .get(id, req.user.userId);

  if (!conv) return res.status(404).json({ error: 'Conversation not found' });

  const messages = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY timestamp ASC')
    .all(id);

  res.json({ conversation: conv, messages });
});

module.exports = router;
