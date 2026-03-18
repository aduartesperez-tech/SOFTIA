'use strict';

const { authenticateToken } = require('./auth');

function requireAdmin(req, res, next) {
  // First verify the JWT
  authenticateToken(req, res, () => {
    if (!req.user?.isAdmin) {
      return res.status(403).json({ error: 'Admin access required' });
    }
    next();
  });
}

module.exports = { requireAdmin };
