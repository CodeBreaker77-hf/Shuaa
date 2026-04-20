const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseMarkdownQuestions } = require('./lib/markdownQuestions');
const { version: APP_VERSION } = require('./package.json');

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));
app.use(express.static('public'));

// --- Data helpers ---
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const USERS_DIR = path.join(DATA_DIR, 'users');
const QUESTIONS_DIR = path.join(DATA_DIR, 'questions');
const LOGS_DIR = path.join(DATA_DIR, 'logs');
if (!fs.existsSync(USERS_DIR)) fs.mkdirSync(USERS_DIR, { recursive: true });
if (!fs.existsSync(QUESTIONS_DIR)) fs.mkdirSync(QUESTIONS_DIR, { recursive: true });
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

// --- Operation log (UTC+8, daily file, human-readable) ---
function utc8Parts(date) {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
  const p = n => String(n).padStart(2, '0');
  return {
    date: `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())}`,
    time: `${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}:${p(shifted.getUTCSeconds())}`
  };
}
function getSetName(setId) {
  const fallback = setId === 'default' ? '默认题库' : setId;
  const metaFile = path.join(QUESTIONS_DIR, `${setId}.meta.json`);
  if (!fs.existsSync(metaFile)) return fallback;
  try { return JSON.parse(fs.readFileSync(metaFile, 'utf-8')).name || fallback; }
  catch { return fallback; }
}
function writeLog(username, action) {
  try {
    const { date, time } = utc8Parts(new Date());
    const line = `[${date} ${time} +0800] ${username} ${action}\n`;
    fs.appendFileSync(path.join(LOGS_DIR, `${date}.log`), line, 'utf-8');
  } catch (e) {
    console.error('writeLog failed:', e.message);
  }
}

function parseChangelogForVersion(version) {
  const file = path.join(__dirname, 'CHANGELOG.md');
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf-8').split('\n');
  const notes = [];
  let inSection = false;
  for (const raw of lines) {
    const head = raw.match(/^##\s+v?(.+?)\s*$/);
    if (head) {
      if (inSection) break;
      if (head[1].trim() === version) inSection = true;
      continue;
    }
    if (inSection) {
      const bullet = raw.match(/^\s*[-*]\s+(.+)$/);
      if (bullet) notes.push(bullet[1].trim());
    }
  }
  return notes;
}
const APP_NOTES = parseChangelogForVersion(APP_VERSION);

// --- Question Sets Management ---
function loadQuestionSet(setId) {
  const file = path.join(QUESTIONS_DIR, `${setId}.json`);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

function listQuestionSets() {
  const files = fs.readdirSync(QUESTIONS_DIR).filter(f => f.endsWith('.json') && !f.endsWith('.meta.json'));
  return files.map(f => {
    const setId = f.replace('.json', '');
    const questions = JSON.parse(fs.readFileSync(path.join(QUESTIONS_DIR, f), 'utf-8'));
    const singleCount = questions.filter(q => q.type === 'single').length;
    const multiCount = questions.filter(q => q.type === 'multi').length;
    // Read metadata if exists
    const metaFile = path.join(QUESTIONS_DIR, `${setId}.meta.json`);
    let meta = { name: setId === 'default' ? '默认题库' : setId };
    if (fs.existsSync(metaFile)) {
      meta = JSON.parse(fs.readFileSync(metaFile, 'utf-8'));
    }
    return {
      id: setId,
      name: meta.name,
      total: questions.length,
      singleCount,
      multiCount,
      createdAt: meta.createdAt || null
    };
  });
}

function getUserFile(username) {
  return path.join(USERS_DIR, `${username}.json`);
}

function loadUser(username) {
  const file = getUserFile(username);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

function saveUser(user) {
  fs.writeFileSync(getUserFile(user.username), JSON.stringify(user, null, 2), 'utf-8');
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password + 'suzhou_quiz_salt').digest('hex');
}

function generateToken(username) {
  return crypto.createHash('sha256').update(username + Date.now() + Math.random()).digest('hex');
}

const TOKENS_FILE = path.join(DATA_DIR, 'tokens.json');
function loadTokens() {
  if (!fs.existsSync(TOKENS_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf-8')); }
  catch { return {}; }
}
function saveTokens() {
  fs.writeFileSync(TOKENS_FILE, JSON.stringify(tokens), 'utf-8');
}
const tokens = loadTokens();

function authMiddleware(req, res, next) {
  const token = req.headers['authorization'];
  if (!token || !tokens[token]) {
    return res.status(401).json({ error: '请先登录' });
  }
  req.username = tokens[token];
  req.user = loadUser(tokens[token]);
  next();
}

// Helper: get user data scoped to a question set
function getUserSetData(user, setId) {
  if (!user.sets) user.sets = {};
  if (!user.sets[setId]) {
    user.sets[setId] = { history: {}, wrongIds: [], focusIds: [], stats: { totalAnswered: 0, totalCorrect: 0, totalAttempts: 0, correctAttempts: 0 } };
  }
  const s = user.sets[setId];
  if (!Array.isArray(s.wrongIds)) s.wrongIds = [];
  if (!Array.isArray(s.focusIds)) s.focusIds = [];
  if (!s.stats) s.stats = { totalAnswered: 0, totalCorrect: 0, totalAttempts: 0, correctAttempts: 0 };
  if (typeof s.stats.totalAttempts !== 'number') s.stats.totalAttempts = 0;
  if (typeof s.stats.correctAttempts !== 'number') s.stats.correctAttempts = 0;
  return s;
}

app.get('/api/version', (req, res) => {
  res.json({ version: APP_VERSION, notes: APP_NOTES });
});

// --- Auth APIs ---
app.post('/api/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });
  if (username.length < 2 || username.length > 20) return res.status(400).json({ error: '用户名长度2-20位' });
  if (password.length < 4) return res.status(400).json({ error: '密码至少4位' });
  if (loadUser(username)) return res.status(400).json({ error: '用户名已存在' });

  const user = {
    username,
    password: hashPassword(password),
    createdAt: new Date().toISOString(),
    // Per-set data: { [setId]: { history, wrongIds, stats } }
    sets: {},
    // Legacy fields kept for migration
    history: {},
    wrongIds: [],
    stats: { totalAnswered: 0, totalCorrect: 0 }
  };
  saveUser(user);

  const token = generateToken(username);
  tokens[token] = username;
  saveTokens();
  res.json({ token, username });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = loadUser(username);
  if (!user || user.password !== hashPassword(password)) {
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  // Migrate old users: move root-level history/wrongIds/stats to sets.default
  if (!user.sets) {
    user.sets = {};
    if (user.history && Object.keys(user.history).length > 0) {
      user.sets['default'] = {
        history: user.history || {},
        wrongIds: user.wrongIds || [],
        focusIds: [...(user.wrongIds || [])],
        stats: user.stats || { totalAnswered: 0, totalCorrect: 0 }
      };
    }
    saveUser(user);
  }
  const token = generateToken(username);
  tokens[token] = username;
  saveTokens();
  res.json({ token, username });
});

// --- Question Set APIs ---
app.get('/api/sets', authMiddleware, (req, res) => {
  res.json({ sets: listQuestionSets() });
});

app.post('/api/sets/upload', authMiddleware, (req, res) => {
  const { name, content } = req.body;
  if (!name || !content) return res.status(400).json({ error: '请提供题库名称和内容' });

  const questions = parseMarkdownQuestions(content);
  if (questions.length === 0) return res.status(400).json({ error: '未能解析出题目，请检查格式' });

  // Generate safe ID from name
  const setId = Date.now().toString(36);
  fs.writeFileSync(path.join(QUESTIONS_DIR, `${setId}.json`), JSON.stringify(questions, null, 2), 'utf-8');
  fs.writeFileSync(path.join(QUESTIONS_DIR, `${setId}.meta.json`), JSON.stringify({
    name,
    createdAt: new Date().toISOString(),
    uploadedBy: req.username
  }, null, 2), 'utf-8');

  writeLog(req.username, `上传了新题库"${name}"（共${questions.length}题）`);
  res.json({
    id: setId,
    name,
    total: questions.length,
    singleCount: questions.filter(q => q.type === 'single').length,
    multiCount: questions.filter(q => q.type === 'multi').length
  });
});

app.put('/api/sets/:setId', authMiddleware, (req, res) => {
  const { setId } = req.params;
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: '名称不能为空' });
  const metaFile = path.join(QUESTIONS_DIR, `${setId}.meta.json`);
  let meta = {};
  if (fs.existsSync(metaFile)) {
    meta = JSON.parse(fs.readFileSync(metaFile, 'utf-8'));
  }
  const oldName = meta.name || setId;
  const newName = name.trim();
  meta.name = newName;
  fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf-8');
  if (oldName !== newName) writeLog(req.username, `将题库"${oldName}"重命名为"${newName}"`);
  res.json({ success: true, name: meta.name });
});

app.delete('/api/sets/:setId', authMiddleware, (req, res) => {
  const { setId } = req.params;
  if (setId === 'default') return res.status(400).json({ error: '不能删除默认题库' });
  const file = path.join(QUESTIONS_DIR, `${setId}.json`);
  const metaFile = path.join(QUESTIONS_DIR, `${setId}.meta.json`);
  const name = getSetName(setId);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  if (fs.existsSync(metaFile)) fs.unlinkSync(metaFile);
  writeLog(req.username, `删除了题库"${name}"`);
  res.json({ success: true });
});

// --- Question APIs (now set-aware) ---
app.get('/api/questions', authMiddleware, (req, res) => {
  const { mode, count, set: setId = 'default' } = req.query;
  const questions = loadQuestionSet(setId);
  if (!questions) return res.status(404).json({ error: '题库不存在' });
  const setData = getUserSetData(req.user, setId);
  const focusIds = new Set(setData.focusIds);

  let source = questions;
  if (mode === 'wrong') {
    const wrongIds = new Set(setData.wrongIds);
    source = questions.filter(q => wrongIds.has(q.id));
  } else if (mode === 'focus') {
    source = questions.filter(q => focusIds.has(q.id));
  } else if (mode === 'unanswered') {
    const history = setData.history || {};
    source = questions.filter(q => !history[q.id]);
  }

  const includeAnswer = mode === 'browse';
  let list = source.map(q => {
    const item = { id: q.id, type: q.type, question: q.question, options: q.options, isFocus: focusIds.has(q.id) };
    if (includeAnswer) { item.answer = q.answer; item.answerText = q.answerText; }
    return item;
  });

  if (mode === 'random') {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    if (count && count !== 'all') list = list.slice(0, parseInt(count, 10));
    list.sort((a, b) => {
      if (a.type === b.type) return 0;
      return a.type === 'single' ? -1 : 1;
    });
  }

  res.json({ questions: list, total: list.length });
});

app.post('/api/answer', authMiddleware, (req, res) => {
  const { questionId, selected, set: setId = 'default' } = req.body;
  const questions = loadQuestionSet(setId);
  if (!questions) return res.status(404).json({ error: '题库不存在' });

  const q = questions.find(q => q.id === questionId);
  if (!q) return res.status(404).json({ error: '题目不存在' });

  const sortedSelected = [...selected].sort();
  const sortedAnswer = [...q.answer].sort();
  const isCorrect = sortedSelected.length === sortedAnswer.length &&
    sortedSelected.every((v, i) => v === sortedAnswer[i]);

  const user = req.user;
  const setData = getUserSetData(user, setId);

  const prev = setData.history[questionId];
  const wasCorrectBefore = !!(prev && prev.wasCorrectBefore);
  if (!prev) setData.stats.totalAnswered++;
  if (isCorrect && !wasCorrectBefore) setData.stats.totalCorrect++;
  setData.stats.totalAttempts++;
  if (isCorrect) setData.stats.correctAttempts++;

  setData.history[questionId] = {
    selected,
    correct: isCorrect,
    lastAnsweredAt: new Date().toISOString(),
    wasCorrectBefore: wasCorrectBefore || isCorrect
  };

  if (isCorrect) {
    setData.wrongIds = setData.wrongIds.filter(id => id !== questionId);
  } else {
    if (!setData.wrongIds.includes(questionId)) setData.wrongIds.push(questionId);
    if (!setData.focusIds.includes(questionId)) setData.focusIds.push(questionId);
  }

  saveUser(user);
  writeLog(req.username, `提交了"${getSetName(setId)}"第${q.id}题答案：选中${sortedSelected.join('') || '空'}，${isCorrect ? '正确' : '错误'}`);
  res.json({ correct: isCorrect, answer: q.answer, answerText: q.answerText });
});

app.delete('/api/wrong/:questionId', authMiddleware, (req, res) => {
  const qid = parseInt(req.params.questionId, 10);
  const setId = (req.body && req.body.set) || req.query.set || 'default';
  const user = req.user;
  const setData = getUserSetData(user, setId);
  setData.wrongIds = setData.wrongIds.filter(id => id !== qid);
  saveUser(user);
  res.json({ success: true });
});

app.post('/api/focus/:questionId', authMiddleware, (req, res) => {
  const qid = parseInt(req.params.questionId, 10);
  const setId = (req.body && req.body.set) || req.query.set || 'default';
  const user = req.user;
  const setData = getUserSetData(user, setId);
  let added = false;
  if (!setData.focusIds.includes(qid)) {
    setData.focusIds.push(qid);
    added = true;
  }
  saveUser(user);
  if (added) writeLog(req.username, `将"${getSetName(setId)}"第${qid}题加入重点集`);
  res.json({ success: true, focused: true });
});

app.delete('/api/focus/:questionId', authMiddleware, (req, res) => {
  const qid = parseInt(req.params.questionId, 10);
  const setId = (req.body && req.body.set) || req.query.set || 'default';
  const user = req.user;
  const setData = getUserSetData(user, setId);
  const removed = setData.focusIds.includes(qid);
  setData.focusIds = setData.focusIds.filter(id => id !== qid);
  saveUser(user);
  if (removed) writeLog(req.username, `将"${getSetName(setId)}"第${qid}题移出重点集`);
  res.json({ success: true, focused: false });
});

app.post('/api/user/mark-version-read', authMiddleware, (req, res) => {
  const { version } = req.body || {};
  if (typeof version !== 'string' || !version) {
    return res.status(400).json({ error: '缺少 version' });
  }
  const user = req.user;
  user.lastReadVersion = version;
  saveUser(user);
  res.json({ success: true, lastReadVersion: version });
});

app.get('/api/stats', authMiddleware, (req, res) => {
  const setId = req.query.set || 'default';
  const questions = loadQuestionSet(setId);
  const user = req.user;
  const setData = getUserSetData(user, setId);

  const answeredCount = Object.keys(setData.history || {}).length;
  if (setData.stats.totalAnswered !== answeredCount || setData.stats.totalCorrect > answeredCount) {
    setData.stats.totalAnswered = answeredCount;
    setData.stats.totalCorrect = Object.values(setData.history || {})
      .filter(h => h && (h.wasCorrectBefore || h.correct)).length;
    Object.entries(setData.history || {}).forEach(([, h]) => {
      if (h && h.correct) h.wasCorrectBefore = true;
    });
    saveUser(user);
  }

  res.json({
    username: user.username,
    lastReadVersion: user.lastReadVersion || null,
    totalQuestions: questions ? questions.length : 0,
    totalAnswered: setData.stats.totalAnswered,
    totalCorrect: setData.stats.totalCorrect,
    totalAttempts: setData.stats.totalAttempts || 0,
    correctAttempts: setData.stats.correctAttempts || 0,
    wrongCount: setData.wrongIds.length,
    focusCount: setData.focusIds.length,
    accuracy: (setData.stats.totalAttempts || 0) > 0
      ? Math.round((setData.stats.correctAttempts || 0) / setData.stats.totalAttempts * 100)
      : 0
  });
});

app.post('/api/user/reset', authMiddleware, (req, res) => {
  const opts = (req.body && req.body.options) || {};
  const resetKeys = ['attempts', 'wrong', 'focus', 'history'].filter(k => opts[k] === true);
  if (resetKeys.length === 0) return res.status(400).json({ error: '请至少选择一项' });

  const user = req.user;
  if (!user.sets) user.sets = {};
  Object.keys(user.sets).forEach(setId => {
    const s = user.sets[setId];
    if (!s.stats) s.stats = { totalAnswered: 0, totalCorrect: 0, totalAttempts: 0, correctAttempts: 0 };
    if (opts.attempts) {
      s.stats.totalAttempts = 0;
      s.stats.correctAttempts = 0;
    }
    if (opts.wrong) s.wrongIds = [];
    if (opts.focus) s.focusIds = [];
    if (opts.history) {
      s.history = {};
      s.stats.totalAnswered = 0;
      s.stats.totalCorrect = 0;
    }
  });
  saveUser(user);

  const labelMap = { attempts: '作答计数', wrong: '错题集', focus: '重点集', history: '答题历史' };
  writeLog(req.username, `重置数据：${resetKeys.map(k => labelMap[k]).join('、')}`);
  res.json({ success: true, reset: resetKeys });
});

app.listen(PORT, () => {
  console.log(`Quiz server running at http://localhost:${PORT}`);
});
