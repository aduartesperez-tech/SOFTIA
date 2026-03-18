'use strict';

const express = require('express');
const OpenAI = require('openai');
const db = require('../database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

router.post('/', async (req, res) => {
  const { conversation_id, message } = req.body;

  if (!conversation_id || !message) {
    return res.status(400).json({ error: 'conversation_id and message are required' });
  }
  if (typeof message !== 'string' || message.trim().length === 0) {
    return res.status(400).json({ error: 'Message cannot be empty' });
  }
  if (message.length > 10000) {
    return res.status(400).json({ error: 'Message exceeds maximum length' });
  }

  const convId = parseInt(conversation_id, 10);
  if (!Number.isInteger(convId)) {
    return res.status(400).json({ error: 'Invalid conversation_id' });
  }

  // Verify ownership
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
    .get(convId, req.user.userId);

  if (!conv) {
    return res.status(404).json({ error: 'Conversation not found' });
  }

  // Persist user message
  db.prepare('INSERT INTO messages (conversation_id, role, content) VALUES (?, ?, ?)').run(
    convId,
    'user',
    message.trim()
  );

  // Fetch full history for context
  const history = db
    .prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY timestamp ASC')
    .all(convId);

  const openaiMessages = [
    { role: 'system', content: conv.personality_prompt },
    ...history.map(m => ({ role: m.role, content: m.content })),
  ];

  // Set up SSE stream
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Nginx: disable buffering

  let fullResponse = '';

  try {
    const stream = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: openaiMessages,
      stream: true,
      max_tokens: 2000,
      temperature: parseFloat(process.env.MODEL_TEMPERATURE ?? '0.7'),
    });

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || '';
      if (content) {
        fullResponse += content;
        res.write(`data: ${JSON.stringify({ content })}\n\n`);
      }
    }

    // Persist assistant response
    db.prepare('INSERT INTO messages (conversation_id, role, content) VALUES (?, ?, ?)').run(
      convId,
      'assistant',
      fullResponse
    );

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    console.error('[chat/openai]', err);

    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to get AI response' });
    } else {
      res.write(`data: ${JSON.stringify({ error: 'AI stream error' })}\n\n`);
      res.end();
    }
  }
});

module.exports = router;
