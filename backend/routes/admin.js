'use strict';

const express = require('express');
const db      = require('../database');
const { requireAdmin } = require('../middleware/admin');

const router = express.Router();
router.use(requireAdmin);

// ─── Dashboard stats ───────────────────────────────────────────────────────────
router.get('/stats', (req, res) => {
  const totalUsers         = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const totalAdmins        = db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1').get().n;
  const totalConversations = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n;
  const totalMessages      = db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
  const userMessages       = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE role = 'user'").get().n;
  const aiMessages         = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE role = 'assistant'").get().n;

  res.json({ totalUsers, totalAdmins, totalConversations, totalMessages, userMessages, aiMessages });
});

// ─── List all users ────────────────────────────────────────────────────────────
router.get('/users', (req, res) => {
  const users = db.prepare(`
    SELECT
      u.id, u.username, u.is_admin, u.created_at,
      COUNT(DISTINCT c.id) AS conversation_count,
      COUNT(DISTINCT m.id) AS message_count
    FROM users u
    LEFT JOIN conversations c ON c.user_id = u.id
    LEFT JOIN messages m ON m.conversation_id = c.id
    GROUP BY u.id
    ORDER BY u.created_at DESC
  `).all();
  res.json(users);
});

// ─── Promote / demote user ─────────────────────────────────────────────────────
router.patch('/users/:id/admin', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });

  // Prevent self-demotion
  if (id === req.user.userId) {
    return res.status(400).json({ error: 'You cannot change your own admin status' });
  }

  const user = db.prepare('SELECT id, is_admin FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const newStatus = user.is_admin ? 0 : 1;
  db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(newStatus, id);

  res.json({ id, is_admin: newStatus });
});

// ─── Delete user (cascades to conversations + messages) ───────────────────────
router.delete('/users/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });

  if (id === req.user.userId) {
    return res.status(400).json({ error: 'You cannot delete your own account' });
  }

  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ success: true });
});

// ─── List all conversations (all users) ───────────────────────────────────────
router.get('/conversations', (req, res) => {
  const rows = db.prepare(`
    SELECT
      c.id, c.chatbot_name, c.personality_prompt, c.created_at,
      u.username AS owner,
      COUNT(m.id) AS message_count
    FROM conversations c
    JOIN users u ON u.id = c.user_id
    LEFT JOIN messages m ON m.conversation_id = c.id
    GROUP BY c.id
    ORDER BY c.created_at DESC
  `).all();
  res.json(rows);
});

// ─── Delete any conversation ───────────────────────────────────────────────────
router.delete('/conversations/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });

  const conv = db.prepare('SELECT id FROM conversations WHERE id = ?').get(id);
  if (!conv) return res.status(404).json({ error: 'Conversation not found' });

  db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  res.json({ success: true });
});

module.exports = router;
