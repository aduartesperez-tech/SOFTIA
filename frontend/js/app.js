'use strict';

// ============================================================
//  STATE — token stored ONLY in memory; clears on page refresh
// ============================================================
let AUTH_TOKEN          = null;
let currentUser         = null;   // { username, userId, isAdmin }
let currentConvId       = null;
let conversations       = [];
let isStreaming         = false;
let adminView           = false;  // true when admin panel is open

// ============================================================
//  API HELPER
// ============================================================
async function api(endpoint, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (AUTH_TOKEN) headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;

  const res = await fetch(endpoint, { ...options, headers: { ...headers, ...options.headers } });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ============================================================
//  AUTH
// ============================================================
async function login(username, password) {
  const data = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  AUTH_TOKEN  = data.token;
  currentUser = { username: data.username, userId: data.userId, isAdmin: data.isAdmin };
  await initDashboard();
}

async function register(username, password) {
  const data = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  AUTH_TOKEN  = data.token;
  currentUser = { username: data.username, userId: data.userId, isAdmin: data.isAdmin };
  await initDashboard();
}

function logout() {
  AUTH_TOKEN        = null;
  currentUser       = null;
  currentConvId     = null;
  conversations     = [];
  isStreaming       = false;
  adminView         = false;
  showAuth();
}

// ============================================================
//  CONVERSATIONS
// ============================================================
async function loadConversations() {
  conversations = await api('/conversations');
  renderSidebar();
}

async function createConversation(name, personality) {
  const conv = await api('/conversations', {
    method: 'POST',
    body: JSON.stringify({ chatbot_name: name, personality_prompt: personality }),
  });
  conversations.unshift(conv);
  renderSidebar();
  await selectConversation(conv.id);
  return conv;
}

async function deleteConversation(id) {
  await api(`/conversations/${id}`, { method: 'DELETE' });
  conversations = conversations.filter(c => c.id !== id);
  if (currentConvId === id) {
    currentConvId = null;
    showWelcome();
  }
  renderSidebar();
}

async function selectConversation(id) {
  currentConvId = id;

  // Active state in sidebar
  document.querySelectorAll('.conv-item').forEach(el => {
    el.classList.toggle('active', Number(el.dataset.id) === id);
  });

  // Update header
  const conv = conversations.find(c => c.id === id);
  if (conv) {
    $('chat-title').textContent       = conv.chatbot_name;
    $('chat-subtitle').textContent    = conv.personality_prompt.slice(0, 90) + (conv.personality_prompt.length > 90 ? '…' : '');
    $('chat-avatar-letter').textContent = conv.chatbot_name[0].toUpperCase();
  }

  // Show chat area, hide welcome & admin panel
  adminView = false;
  $('welcome-screen').classList.add('hidden');
  $('admin-panel')?.classList.add('hidden');
  $('chat-area').classList.remove('hidden');
  $('input-area').classList.remove('hidden');

  // Clear and load messages
  const box = $('messages');
  box.innerHTML = '';
  showTypingEl(box);

  try {
    const { messages } = await api(`/conversations/${id}/messages`);
    removeTypingEl(box);

    if (messages.length === 0) {
      box.innerHTML = `
        <div class="flex items-center justify-center h-full">
          <p class="text-slate-500 text-sm italic">Aún no hay mensajes — ¡di algo!</p>
        </div>`;
    } else {
      messages.forEach(m => appendMessage(m.role, m.content, false));
      scrollBottom();
    }
  } catch (err) {
    removeTypingEl(box);
    showToast(err.message, 'error');
  }
}

// ============================================================
//  CHAT — SEND WITH STREAMING
// ============================================================
async function sendMessage(text) {
  text = text.trim();
  if (!text || isStreaming || !currentConvId) return;

  isStreaming = true;
  const input = $('message-input');
  const box   = $('messages');

  // Remove empty-state message
  box.querySelector('.flex.items-center.justify-center')?.remove();

  // Show user bubble
  appendMessage('user', text, true);

  // Reset input
  input.value       = '';
  input.style.height = 'auto';
  updateSendBtn();
  input.disabled    = true;

  // Typing indicator
  const typingEl = createTypingEl();
  box.appendChild(typingEl);
  scrollBottom();

  try {
    const res = await fetch('/chat', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${AUTH_TOKEN}` },
      body:    JSON.stringify({ conversation_id: currentConvId, message: text }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Request failed');
    }

    typingEl.remove();

    // Create streaming bubble
    const conv      = conversations.find(c => c.id === currentConvId);
    const initLetter = conv ? conv.chatbot_name[0].toUpperCase() : 'AI';
    const streamEl  = createStreamBubble(initLetter);
    box.appendChild(streamEl);
    scrollBottom();

    const contentDiv = streamEl.querySelector('.stream-text');
    const reader  = res.body.getReader();
    const decoder = new TextDecoder();
    let   buffer  = '';
    let   full    = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') break;
        try {
          const parsed = JSON.parse(raw);
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.content) {
            full += parsed.content;
            contentDiv.innerHTML = renderMarkdown(full) + '<span class="stream-cursor"></span>';
            scrollBottom();
          }
        } catch (e) {
          if (e.message !== 'Unexpected token' && !e.message.startsWith('Expected')) throw e;
        }
      }
    }

    // Finalise — remove cursor
    contentDiv.innerHTML = renderMarkdown(full);

  } catch (err) {
    typingEl?.remove();
    showToast(err.message, 'error');
  } finally {
    isStreaming    = false;
    input.disabled = false;
    input.focus();
    updateSendBtn();
  }
}

// ============================================================
//  UI — RENDER SIDEBAR
// ============================================================
function renderSidebar() {
  const list = $('conversations-list');

  if (conversations.length === 0) {
    list.innerHTML = `
      <div class="px-4 py-10 text-center">
        <div class="w-12 h-12 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto mb-3">
          <svg class="w-6 h-6 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
              d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"/>
          </svg>
        </div>
        <p class="text-slate-500 text-sm">Sin chats aún</p>
        <p class="text-slate-600 text-xs mt-1">Haz clic en <strong class="text-slate-500">Nuevo Chat</strong> para comenzar</p>
      </div>`;
    return;
  }

  list.innerHTML = conversations.map(conv => `
    <div class="conv-item group flex items-center gap-3 px-3 py-2.5 mx-2 rounded-xl cursor-pointer ${conv.id === currentConvId ? 'active' : ''}"
         data-id="${conv.id}"
         onclick="selectConversation(${conv.id})">

      <div class="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-700/30 to-indigo-700/30 border border-violet-500/20 flex items-center justify-center flex-shrink-0 text-violet-300 font-semibold text-xs">
        ${escHtml(conv.chatbot_name[0].toUpperCase())}
      </div>

      <div class="flex-1 min-w-0">
        <p class="text-sm font-medium text-slate-200 truncate">${escHtml(conv.chatbot_name)}</p>
        <p class="text-xs text-slate-500 truncate">${formatDate(conv.created_at)}</p>
      </div>

      <button
        onclick="event.stopPropagation(); confirmDelete(${conv.id})"
        class="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg hover:bg-red-500/15 text-slate-600 hover:text-red-400 transition-all duration-150 flex-shrink-0"
        title="Eliminar">
        <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
        </svg>
      </button>
    </div>
  `).join('');
}

// ============================================================
//  UI — MESSAGES
// ============================================================
function appendMessage(role, content, animate) {
  const box    = $('messages');
  const isUser = role === 'user';
  const conv   = conversations.find(c => c.id === currentConvId);
  const letter = conv ? conv.chatbot_name[0].toUpperCase() : 'AI';

  const el = document.createElement('div');
  el.className = `flex gap-3 ${isUser ? 'justify-end' : 'justify-start'} ${animate ? 'message-animate' : ''}`;

  if (isUser) {
    el.innerHTML = `
      <div class="max-w-[75%] flex flex-col items-end gap-1">
        <div class="bg-gradient-to-br from-violet-600 to-indigo-600 text-white px-4 py-3 rounded-2xl rounded-tr-sm shadow-lg shadow-violet-900/20">
          <p class="text-sm leading-relaxed whitespace-pre-wrap break-words">${escHtml(content)}</p>
        </div>
      </div>
      <div class="w-8 h-8 rounded-full bg-gradient-to-br from-violet-700 to-indigo-700 flex items-center justify-center flex-shrink-0 mt-1 shadow text-white text-xs font-bold">
        ${escHtml(currentUser.username[0].toUpperCase())}
      </div>`;
  } else {
    el.innerHTML = `
      <div class="w-8 h-8 rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center flex-shrink-0 mt-1 text-white text-xs font-bold shadow">
        ${escHtml(letter)}
      </div>
      <div class="max-w-[75%]">
        <div class="bg-slate-800/80 border border-slate-700/50 px-4 py-3 rounded-2xl rounded-tl-sm shadow">
          <div class="text-sm text-slate-100 leading-relaxed message-content">${renderMarkdown(content)}</div>
        </div>
      </div>`;
  }

  box.appendChild(el);
  return el;
}

function createStreamBubble(letter) {
  const el = document.createElement('div');
  el.className = 'flex gap-3 justify-start message-animate';
  el.innerHTML = `
    <div class="w-8 h-8 rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center flex-shrink-0 mt-1 text-white text-xs font-bold shadow">
      ${escHtml(letter)}
    </div>
    <div class="max-w-[75%]">
      <div class="bg-slate-800/80 border border-slate-700/50 px-4 py-3 rounded-2xl rounded-tl-sm shadow">
        <div class="text-sm text-slate-100 leading-relaxed message-content stream-text"></div>
      </div>
    </div>`;
  return el;
}

function createTypingEl() {
  const el = document.createElement('div');
  el.className = 'flex gap-3 justify-start typing-holder';
  el.innerHTML = `
    <div class="w-8 h-8 rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center flex-shrink-0">
      <svg class="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
        <path d="M10 2a8 8 0 100 16A8 8 0 0010 2zm0 14a6 6 0 110-12 6 6 0 010 12zm-1-5h2v2H9v-2zm0-6h2v4H9V5z"/>
      </svg>
    </div>
    <div class="bg-slate-800/80 border border-slate-700/50 px-4 py-3 rounded-2xl rounded-tl-sm">
      <div class="flex gap-1.5 items-center" style="height:20px">
        <span class="typing-dot"></span>
        <span class="typing-dot"></span>
        <span class="typing-dot"></span>
      </div>
    </div>`;
  return el;
}

function showTypingEl(box) {
  if (!box.querySelector('.typing-holder')) {
    box.appendChild(createTypingEl());
    scrollBottom();
  }
}
function removeTypingEl(box) {
  box.querySelector('.typing-holder')?.remove();
}

function scrollBottom() {
  const box = $('messages');
  box.scrollTop = box.scrollHeight;
}

// ============================================================
//  UI — WELCOME SCREEN
// ============================================================
function showWelcome() {
  adminView = false;
  $('welcome-screen').classList.remove('hidden');
  $('chat-area').classList.add('hidden');
  $('input-area').classList.add('hidden');
  $('admin-panel')?.classList.add('hidden');
  $('chat-title').textContent         = 'SOFTIA';
  $('chat-subtitle').textContent      = 'Selecciona una conversación o crea una nueva';
  $('chat-avatar-letter').textContent = '✦';
}

// ============================================================
//  MODAL — NEW CONVERSATION
// ============================================================
const PRESETS = [
  {
    name: 'Asistente Útil',
    prompt: 'You are a helpful, friendly, and knowledgeable AI assistant. You provide clear, accurate, and well-structured answers.',
  },
  {
    name: 'Escritor Creativo',
    prompt: 'You are a creative and imaginative AI with a flair for storytelling. You help with writing, brainstorming, and creative projects with originality and flair.',
  },
  {
    name: 'Experto en Código',
    prompt: 'You are an expert software engineer with mastery of many programming languages, frameworks, and best practices. You write clean, efficient code with clear explanations.',
  },
  {
    name: 'Maestro Socrático',
    prompt: 'You are a patient and insightful teacher. Rather than giving direct answers, you guide the learner through thoughtful questions, helping them discover answers themselves.',
  },
  {
    name: 'Coach de Vida',
    prompt: 'You are an empathetic and motivating life coach. You listen actively, offer practical guidance, and help people set and achieve meaningful goals.',
  },
];

let selectedPreset = null;

function openModal() {
  selectedPreset = null;
  $('conv-name').value        = '';
  $('conv-personality').value = '';
  renderPresets();
  $('new-conv-modal').classList.remove('hidden');
  $('conv-name').focus();
}

function closeModal() {
  $('new-conv-modal').classList.add('hidden');
}

function renderPresets() {
  $('presets').innerHTML = PRESETS.map((p, i) => `
    <button
      class="preset-btn text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-400 font-medium"
      data-idx="${i}"
      onclick="pickPreset(${i})">
      ${escHtml(p.name)}
    </button>`).join('');
}

function pickPreset(i) {
  selectedPreset = i;
  $('conv-name').value        = PRESETS[i].name;
  $('conv-personality').value = PRESETS[i].prompt;

  document.querySelectorAll('.preset-btn').forEach((btn, idx) => {
    btn.classList.toggle('selected', idx === i);
  });
}

async function submitModal() {
  const name        = $('conv-name').value.trim();
  const personality = $('conv-personality').value.trim();

  if (!name) { showToast('Por favor ingresa un nombre para el chatbot', 'error'); return; }
  if (!personality) { showToast('Por favor ingresa un prompt de personalidad', 'error'); return; }

  const btn = $('create-btn');
  btn.disabled   = true;
  btn.innerHTML  = `<svg class="animate-spin w-4 h-4 mr-2 inline" fill="none" viewBox="0 0 24 24">
    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
  </svg>Creando…`;

  try {
    await createConversation(name, personality);
    closeModal();
    showToast(`"${name}" creado!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled  = false;
    btn.innerHTML = 'Crear Chat';
  }
}

function confirmDelete(id) {
  const conv = conversations.find(c => c.id === id);
  if (!conv) return;
  if (confirm(`¿Eliminar "${conv.chatbot_name}"?\nEsto eliminará permanentemente todos los mensajes.`)) {
    deleteConversation(id)
      .then(() => showToast('Conversación eliminada', 'success'))
      .catch(err => showToast(err.message, 'error'));
  }
}

// ============================================================
//  TOAST
// ============================================================
function showToast(message, type = 'info') {
  const container = $('toast-container');
  const palette = {
    success: 'bg-emerald-900/90 border-emerald-500/40 text-emerald-200',
    error:   'bg-red-900/90 border-red-500/40 text-red-200',
    info:    'bg-slate-800/90 border-slate-600/40 text-slate-200',
  };
  const icon = { success: '✓', error: '✕', info: 'ℹ' };

  const el = document.createElement('div');
  el.className = `toast-enter flex items-center gap-3 px-4 py-3 rounded-xl border backdrop-blur-sm text-sm font-medium shadow-2xl ${palette[type] || palette.info}`;
  el.innerHTML = `
    <span class="w-5 h-5 flex items-center justify-center rounded-full bg-current/10 text-xs font-bold flex-shrink-0">${icon[type] || icon.info}</span>
    <span>${escHtml(message)}</span>`;

  container.appendChild(el);

  setTimeout(() => {
    el.classList.replace('toast-enter', 'toast-exit');
    setTimeout(() => el.remove(), 320);
  }, 3500);
}

// ============================================================
//  AUTH TABS
// ============================================================
function switchTab(tab) {
  const tabs  = { login: $('tab-login'),    register: $('tab-register') };
  const forms = { login: $('form-login'),   register: $('form-register') };

  Object.keys(tabs).forEach(k => {
    tabs[k].classList.toggle('active', k === tab);
    forms[k].classList.toggle('hidden', k !== tab);
  });
}

// ============================================================
//  FORM HANDLERS
// ============================================================
async function handleLogin(e) {
  e.preventDefault();
  const username = $('l-username').value.trim();
  const password = $('l-password').value;
  const btn      = $('l-btn');
  const errEl    = $('l-error');

  errEl.classList.add('hidden');
  setLoading(btn, true, 'Iniciando sesión…');

  try {
    await login(username, password);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
    setLoading(btn, false, 'Iniciar Sesión');
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const username = $('r-username').value.trim();
  const password = $('r-password').value;
  const confirm  = $('r-confirm').value;
  const btn      = $('r-btn');
  const errEl    = $('r-error');

  errEl.classList.add('hidden');

  if (password !== confirm) {
    errEl.textContent = 'Las contraseñas no coinciden';
    errEl.classList.remove('hidden');
    return;
  }

  setLoading(btn, true, 'Creando cuenta…');

  try {
    await register(username, password);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
    setLoading(btn, false, 'Crear Cuenta');
  }
}

function setLoading(btn, loading, label) {
  btn.disabled  = loading;
  btn.innerHTML = loading
    ? `<svg class="animate-spin w-4 h-4 mr-2 inline" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
       </svg>${label}`
    : label;
}

// ============================================================
//  ADMIN PANEL
// ============================================================
async function openAdminPanel() {
  adminView = true;
  $('welcome-screen').classList.add('hidden');
  $('chat-area').classList.add('hidden');
  $('input-area').classList.add('hidden');
  $('admin-panel').classList.remove('hidden');

  $('chat-title').textContent    = 'Panel de Administración';
  $('chat-subtitle').textContent = 'Gestión de la plataforma';
  $('chat-avatar-letter').textContent = '⚙';

  // Clear active conv
  currentConvId = null;
  document.querySelectorAll('.conv-item').forEach(el => el.classList.remove('active'));

  await loadAdminStats();
  await loadAdminUsers();
  await loadAdminConversations();
}

async function loadAdminStats() {
  try {
    const s = await api('/admin/stats');
    $('stat-users').textContent         = s.totalUsers;
    $('stat-admins').textContent        = s.totalAdmins;
    $('stat-conversations').textContent = s.totalConversations;
    $('stat-messages').textContent      = s.totalMessages;
    $('stat-user-msgs').textContent     = s.userMessages;
    $('stat-ai-msgs').textContent       = s.aiMessages;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadAdminUsers() {
  const tbody = $('admin-users-body');
  tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-6 text-center text-slate-500 text-sm">Cargando…</td></tr>`;
  try {
    const users = await api('/admin/users');
    tbody.innerHTML = users.map(u => `
      <tr class="border-b border-slate-800/60 hover:bg-slate-800/30 transition-colors">
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <div class="w-7 h-7 rounded-full bg-gradient-to-br from-violet-700 to-indigo-700 flex items-center justify-center text-white text-xs font-bold">
              ${escHtml(u.username[0].toUpperCase())}
            </div>
            <span class="text-sm font-medium text-slate-200">${escHtml(u.username)}</span>
          </div>
        </td>
        <td class="px-4 py-3">
          <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${u.is_admin ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30' : 'bg-slate-700/50 text-slate-400 border border-slate-600/30'}">
            ${u.is_admin ? '⚙ Admin' : 'Usuario'}
          </span>
        </td>
        <td class="px-4 py-3 text-sm text-slate-400">${u.conversation_count}</td>
        <td class="px-4 py-3 text-sm text-slate-400">${u.message_count}</td>
        <td class="px-4 py-3 text-xs text-slate-500">${formatDate(u.created_at)}</td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-1">
            ${u.id !== currentUser.userId ? `
              <button onclick="toggleAdminStatus(${u.id}, ${u.is_admin})"
                class="px-2 py-1 rounded-lg text-xs font-medium ${u.is_admin ? 'bg-slate-700 hover:bg-slate-600 text-slate-300' : 'bg-violet-600/20 hover:bg-violet-600/30 text-violet-300'} transition-colors border border-slate-600/30"
                title="${u.is_admin ? 'Degradar a usuario' : 'Promover a admin'}">
                ${u.is_admin ? 'Degradar' : 'Promover'}
              </button>
              <button onclick="adminDeleteUser(${u.id}, '${escHtml(u.username)}')"
                class="px-2 py-1 rounded-lg text-xs font-medium bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors border border-red-500/20">
                Eliminar
              </button>
            ` : `<span class="text-xs text-slate-600 italic">tú</span>`}
          </div>
        </td>
      </tr>
    `).join('') || `<tr><td colspan="6" class="px-4 py-6 text-center text-slate-500 text-sm">No se encontraron usuarios</td></tr>`;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadAdminConversations() {
  const tbody = $('admin-convs-body');
  tbody.innerHTML = `<tr><td colspan="5" class="px-4 py-6 text-center text-slate-500 text-sm">Cargando…</td></tr>`;
  try {
    const convs = await api('/admin/conversations');
    tbody.innerHTML = convs.map(c => `
      <tr class="border-b border-slate-800/60 hover:bg-slate-800/30 transition-colors">
        <td class="px-4 py-3">
          <p class="text-sm font-medium text-slate-200">${escHtml(c.chatbot_name)}</p>
          <p class="text-xs text-slate-500 truncate max-w-xs">${escHtml(c.personality_prompt.slice(0, 60))}…</p>
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-1.5">
            <div class="w-5 h-5 rounded-full bg-violet-700/50 flex items-center justify-center text-white text-xs font-bold">
              ${escHtml(c.owner[0].toUpperCase())}
            </div>
            <span class="text-sm text-slate-300">${escHtml(c.owner)}</span>
          </div>
        </td>
        <td class="px-4 py-3 text-sm text-slate-400">${c.message_count}</td>
        <td class="px-4 py-3 text-xs text-slate-500">${formatDate(c.created_at)}</td>
        <td class="px-4 py-3">
          <button onclick="adminDeleteConv(${c.id}, '${escHtml(c.chatbot_name)}')"
            class="px-2 py-1 rounded-lg text-xs font-medium bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors border border-red-500/20">
            Eliminar
          </button>
        </td>
      </tr>
    `).join('') || `<tr><td colspan="5" class="px-4 py-6 text-center text-slate-500 text-sm">No se encontraron conversaciones</td></tr>`;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function toggleAdminStatus(userId, currentIsAdmin) {
  try {
    await api(`/admin/users/${userId}/admin`, { method: 'PATCH' });
    showToast(currentIsAdmin ? 'Usuario degradado' : 'Usuario promovido a admin', 'success');
    await loadAdminUsers();
    await loadAdminStats();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function adminDeleteUser(userId, username) {
  if (!confirm(`¿Eliminar al usuario "${username}"?\nEsto también eliminará todas sus conversaciones y mensajes.`)) return;
  try {
    await api(`/admin/users/${userId}`, { method: 'DELETE' });
    showToast(`Usuario "${username}" eliminado`, 'success');
    await loadAdminUsers();
    await loadAdminStats();
    await loadAdminConversations();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function adminDeleteConv(convId, name) {
  if (!confirm(`¿Eliminar la conversación "${name}"?`)) return;
  try {
    await api(`/admin/conversations/${convId}`, { method: 'DELETE' });
    showToast('Conversación eliminada', 'success');
    await loadAdminConversations();
    await loadAdminStats();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ============================================================
//  VIEW MANAGEMENT
// ============================================================
function showAuth() {
  $('auth-section').classList.remove('hidden');
  $('dashboard-section').classList.add('hidden');
  if (typeof AOS !== 'undefined') AOS.refresh();
}

async function initDashboard() {
  $('auth-section').classList.add('hidden');
  $('dashboard-section').classList.remove('hidden');

  $('username-display').textContent   = currentUser.username;
  $('user-avatar-letter').textContent = currentUser.username[0].toUpperCase();

  // Show/hide admin button
  const adminBtn = $('admin-btn');
  if (adminBtn) adminBtn.classList.toggle('hidden', !currentUser.isAdmin);

  await loadConversations();
  showWelcome();
}

// ============================================================
//  UTILITIES
// ============================================================
function $(id)        { return document.getElementById(id); }
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderMarkdown(content) {
  if (typeof marked === 'undefined') return `<p>${escHtml(content)}</p>`;
  return marked.parse(content);
}

function formatDate(dateStr) {
  const d   = new Date(dateStr);
  const now = new Date();
  const diff = (now - d) / 1000;
  if (diff < 60)          return 'justo ahora';
  if (diff < 3600)        return `hace ${Math.floor(diff / 60)} min`;
  if (diff < 86400)       return `hace ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 7)   return `hace ${Math.floor(diff / 86400)} d`;
  return d.toLocaleDateString();
}

function updateSendBtn() {
  const input = $('message-input');
  const btn   = $('send-btn');
  if (btn) btn.disabled = !input?.value.trim() || isStreaming;
}

function autoResize() {
  const input = $('message-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 180) + 'px';
  updateSendBtn();
}

// ============================================================
//  INIT
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  // AOS
  if (typeof AOS !== 'undefined') {
    AOS.init({ duration: 550, easing: 'ease-out-cubic', once: true, offset: 30 });
  }

  // marked
  if (typeof marked !== 'undefined') {
    marked.setOptions({ breaks: true, gfm: true });
  }

  // Message input
  const input = $('message-input');
  if (input) {
    input.addEventListener('input', autoResize);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage(input.value);
      }
    });
  }

  // Modal — close on backdrop click
  $('new-conv-modal')?.addEventListener('click', e => {
    if (e.target === $('new-conv-modal')) closeModal();
  });

  // No token in memory → show login
  showAuth();
});
