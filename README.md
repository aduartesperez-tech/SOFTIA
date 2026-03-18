# SOFTIA — AI Chat Platform

A modern, production-quality chatbot web application built with **Node.js**, **Express**, **SQLite**, and **OpenAI GPT-4o mini**. Features a fully animated, glassmorphism-styled UI with Tailwind CSS.

---

## Features

- **Authentication** — Register & login with bcrypt-hashed passwords
- **Session security** — JWT stored in memory only (clears on page refresh, as required)
- **Multiple conversations** — Each with a custom chatbot name & personality
- **Real-time streaming** — AI responses stream token by token via SSE
- **Persistent history** — All messages stored in SQLite, full context sent to OpenAI
- **Markdown rendering** — AI responses support code blocks, lists, tables, etc.
- **Modern UI** — Glassmorphism, animations (AOS), Tailwind CSS, dark theme

---

## Project Structure

```
SOFTIA/
├── README.md
├── backend/
│   ├── package.json
│   ├── server.js          # Express app entry point
│   ├── database.js        # SQLite setup & schema
│   ├── .env.example       # Environment variable template
│   ├── middleware/
│   │   └── auth.js        # JWT verification middleware
│   └── routes/
│       ├── auth.js        # POST /auth/login, /auth/register
│       ├── conversations.js  # GET/POST/DELETE /conversations
│       └── chat.js        # POST /chat (SSE streaming)
└── frontend/
    ├── index.html         # Single-page application
    ├── css/
    │   └── custom.css     # Animations, glassmorphism, custom styles
    └── js/
        └── app.js         # All frontend logic
```

---

## Setup Instructions

### 1. Prerequisites

- [Node.js](https://nodejs.org/) v18 or later
- An [OpenAI API key](https://platform.openai.com/api-keys)

### 2. Install dependencies

```bash
cd backend
npm install
```

### 3. Configure environment

```bash
cp .env.example .env
```

Edit `.env`:

```env
PORT=3000
JWT_SECRET=replace-with-a-long-random-secret-string
OPENAI_API_KEY=sk-your-actual-openai-api-key
```

> **Tip:** Generate a strong secret with:
> ```bash
> node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
> ```

### 4. Start the server

```bash
# Development (auto-restart on changes)
npm run dev

# Production
npm start
```

### 5. Open the app

Navigate to **http://localhost:3000** in your browser.

---

## API Endpoints

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/auth/register` | No | Create account |
| POST | `/auth/login` | No | Sign in, returns JWT |
| GET | `/conversations` | JWT | List user conversations |
| POST | `/conversations` | JWT | Create conversation |
| DELETE | `/conversations/:id` | JWT | Delete conversation |
| GET | `/conversations/:id/messages` | JWT | Get messages |
| POST | `/chat` | JWT | Send message (SSE stream) |

---

## Database Schema

```sql
CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    UNIQUE NOT NULL,
  password_hash TEXT    NOT NULL,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE conversations (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER NOT NULL,
  chatbot_name      TEXT    NOT NULL,
  personality_prompt TEXT   NOT NULL,
  created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE messages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  role            TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
  content         TEXT    NOT NULL,
  timestamp       DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);
```

---

## Security Notes

- Passwords are hashed with **bcrypt (cost factor 12)**
- JWT tokens expire after **24 hours**
- Tokens are stored **in memory only** — automatically cleared on page refresh
- All inputs are validated and sanitized
- SQL uses parameterized queries (no injection risk)
- OpenAI API key is stored server-side in `.env` (never exposed to client)

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Node.js, Express |
| Database | SQLite (better-sqlite3) |
| Auth | bcryptjs, jsonwebtoken |
| AI | OpenAI SDK (GPT-4o mini) |
| Frontend | Vanilla JS (SPA) |
| Styling | Tailwind CSS CDN |
| Animations | AOS (Animate On Scroll) |
| Markdown | marked.js |
| Syntax highlighting | highlight.js |
| Fonts | Inter (Google Fonts) |
