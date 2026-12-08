const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const isDev = !app.isPackaged;
const exeDir = isDev ? __dirname : path.dirname(app.getPath('exe'));
const installDir = isDev
  ? __dirname
  : (process.env.PORTABLE_EXECUTABLE_DIR || (path.basename(exeDir) === '词屿-修复程序' ? path.dirname(exeDir) : exeDir));
const dataDir = process.env.CIYU_DATA_DIR || (isDev ? path.join(__dirname, 'data') : path.join(installDir, '学习数据'));
const weeklyDir = path.join(dataDir, '每周合集');
fs.mkdirSync(weeklyDir, { recursive: true });
app.setPath('userData', path.join(dataDir, '系统'));
fs.mkdirSync(path.join(dataDir, '系统'), { recursive: true });

let mainWindow;
let db;
let dictionaryDb;
let oxfordDb;
let settings = {};

function today(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function mondayOf(date = new Date()) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = result.getDay() || 7;
  result.setDate(result.getDate() - day + 1);
  return result;
}

function weekKeyOf(date = new Date()) {
  const monday = mondayOf(date);
  const thursday = addDays(monday, 3);
  const year = thursday.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const firstMonday = mondayOf(jan4);
  const week = Math.floor((monday - firstMonday) / 604800000) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function weekRange(weekKey) {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!match) throw new Error('无效的周编号');
  const year = Number(match[1]);
  const week = Number(match[2]);
  const start = addDays(mondayOf(new Date(year, 0, 4)), (week - 1) * 7);
  return { start: today(start), end: today(addDays(start, 6)) };
}

function normalizeWord(word) {
  return word.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

function stripHtml(value = '') {
  return String(value).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

function parseJson(value, fallback = []) {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
}

function rowToWord(row) {
  if (!row) return null;
  return {
    ...row,
    examples: parseJson(row.examples),
    phrases: parseJson(row.phrases),
    grammar: parseJson(row.grammar),
    oxford: Boolean(row.oxford),
    oxford10: Boolean(row.oxford10)
  };
}

function initDatabase() {
  db = new DatabaseSync(path.join(dataDir, 'vocabulary.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT NOT NULL,
      normalized TEXT NOT NULL,
      input_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      phonetic TEXT DEFAULT '',
      translation TEXT DEFAULT '',
      definition TEXT DEFAULT '',
      pos TEXT DEFAULT '',
      tags TEXT DEFAULT '',
      oxford INTEGER DEFAULT 0,
      oxford10 INTEGER DEFAULT 0,
      exchange TEXT DEFAULT '',
      examples TEXT DEFAULT '[]',
      phrases TEXT DEFAULT '[]',
      grammar TEXT DEFAULT '[]',
      audio_uk TEXT DEFAULT '',
      audio_us TEXT DEFAULT '',
      source TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      status TEXT DEFAULT 'new',
      lookup_state TEXT DEFAULT 'pending',
      UNIQUE(normalized, input_date)
    );
    CREATE INDEX IF NOT EXISTS idx_words_date ON words(input_date DESC);
    CREATE INDEX IF NOT EXISTS idx_words_normalized ON words(normalized);
    CREATE TABLE IF NOT EXISTS weekly_summaries (
      week_key TEXT PRIMARY KEY,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      word_count INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      html_path TEXT NOT NULL,
      csv_path TEXT NOT NULL
    );
  `);

  const wordColumns = db.prepare('PRAGMA table_info(words)').all().map(column => column.name);
  if (!wordColumns.includes('oxford10')) db.exec('ALTER TABLE words ADD COLUMN oxford10 INTEGER DEFAULT 0');

  const dictionaryPath = isDev
    ? path.join(__dirname, 'resources', 'dictionary.db')
    : path.join(process.resourcesPath, 'dictionary.db');
  if (fs.existsSync(dictionaryPath)) {
    dictionaryDb = new DatabaseSync(dictionaryPath, { readOnly: true });
  }
  const oxfordPath = isDev
    ? path.join(__dirname, 'resources', 'oxford.db')
    : path.join(process.resourcesPath, 'oxford.db');
  if (fs.existsSync(oxfordPath)) oxfordDb = new DatabaseSync(oxfordPath, { readOnly: true });
}

function loadSettings() {
  const file = path.join(dataDir, 'settings.json');
  try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { settings = {}; }
}

function saveSettingsFile() {
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(settings, null, 2), 'utf8');
}

function localLookup(word) {
  if (!dictionaryDb) return null;
  let row = dictionaryDb.prepare('SELECT * FROM entries WHERE word = ? COLLATE NOCASE LIMIT 1').get(word);
  if (!row) {
    row = dictionaryDb.prepare('SELECT * FROM entries WHERE sw = ? LIMIT 1').get(normalizeWord(word).replace(/[^a-z0-9]/g, ''));
  }
  if (!row) return null;
  const grammar = [];
  const labels = { p: '过去式', d: '过去分词', i: '现在分词', 3: '第三人称单数', r: '比较级', t: '最高级', s: '复数', 0: '原形' };
  for (const part of String(row.exchange || '').split('/')) {
    const index = part.indexOf(':');
    if (index > 0 && labels[part.slice(0, index)]) {
      grammar.push({ name: labels[part.slice(0, index)], value: part.slice(index + 1) });
    }
  }
  if (row.pos) grammar.push({ name: '语料库词性', value: row.pos });
  return {
    phonetic: row.phonetic || '',
    translation: row.translation || '',
    definition: row.definition || '',
    pos: row.pos || '',
    tags: row.tag || '',
    oxford: row.oxford ? 1 : 0,
    exchange: row.exchange || '',
    grammar,
    source: 'ECDICT 本地词库'
  };
}

function oxfordLookup(word) {
  if (!oxfordDb) return null;
  let row = oxfordDb.prepare('SELECT * FROM entries WHERE word = ? COLLATE NOCASE LIMIT 1').get(word);
  if (!row) {
    const alias = oxfordDb.prepare('SELECT target FROM aliases WHERE alias = ? COLLATE NOCASE LIMIT 1').get(word);
    if (alias) row = oxfordDb.prepare('SELECT * FROM entries WHERE word = ? COLLATE NOCASE LIMIT 1').get(alias.target);
  }
  if (!row) {
    const sw = normalizeWord(word).replace(/[^a-z0-9]/g, '');
    row = oxfordDb.prepare('SELECT * FROM entries WHERE sw = ? LIMIT 1').get(sw);
  }
  if (!row) return null;
  return {
    phonetic: row.phonetic_uk || row.phonetic_us || '',
    translation: parseJson(row.translations).join('\n'),
    definition: parseJson(row.definitions).join('\n'),
    pos: row.pos || '',
    oxford: row.oxford3000 ? 1 : 0,
    oxford10: 1,
    examples: parseJson(row.examples),
    phrases: parseJson(row.phrases),
    grammar: parseJson(row.grammar),
    source: '牛津高阶英汉双解词典（第10版）'
  };
}

function mergeWord(id, info, state = 'ready') {
  const current = db.prepare('SELECT * FROM words WHERE id = ?').get(id);
  if (!current) return null;
  const preferCurrent = Boolean(current.oxford10) && info.source !== '牛津高阶英汉双解词典（第10版）';
  const existingGrammar = parseJson(current.grammar);
  const grammarMap = new Map();
  for (const item of [...existingGrammar, ...(info.grammar || [])]) {
    if (item && item.name && item.value) grammarMap.set(`${item.name}:${item.value}`, item);
  }
  const uniqueBy = (items, keyFn) => {
    const map = new Map();
    for (const item of items || []) {
      const key = keyFn(item);
      if (key && !map.has(key)) map.set(key, item);
    }
    return [...map.values()];
  };
  const examples = uniqueBy(preferCurrent ? [...parseJson(current.examples), ...(info.examples || [])] : [...(info.examples || []), ...parseJson(current.examples)], x => `${x.en}|${x.zh || ''}`).slice(0, 12);
  const phrases = uniqueBy(preferCurrent ? [...parseJson(current.phrases), ...(info.phrases || [])] : [...(info.phrases || []), ...parseJson(current.phrases)], x => `${x.en}|${x.zh || ''}`).slice(0, 20);
  const sources = new Set(String(current.source || '').split(' + ').filter(Boolean));
  if (info.source) sources.add(info.source);
  const updatedAt = new Date().toISOString();
  const preferredText = (field) => preferCurrent ? (current[field] || info[field] || '') : (info[field] || current[field] || '');
  db.prepare(`UPDATE words SET phonetic=?, translation=?, definition=?, pos=?, tags=?, oxford=?, oxford10=?, exchange=?,
    examples=?, phrases=?, grammar=?, audio_uk=?, audio_us=?, source=?, lookup_state=?, updated_at=? WHERE id=?`).run(
    preferredText('phonetic'), preferredText('translation'), preferredText('definition'), preferredText('pos'),
    info.tags || current.tags || '', info.oxford ?? current.oxford ?? 0, info.oxford10 ?? current.oxford10 ?? 0,
    info.exchange || current.exchange || '', JSON.stringify(examples), JSON.stringify(phrases),
    JSON.stringify([...grammarMap.values()]), info.audioUk || current.audio_uk || '',
    info.audioUs || current.audio_us || '', [...sources].join(' + '), state, updatedAt, id
  );
  return rowToWord(db.prepare('SELECT * FROM words WHERE id = ?').get(id));
}

function youdaoAudio(query, type) {
  return query ? `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(query)}&type=${type}` : '';
}

async function fetchJson(url, options = {}, timeout = 12000) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeout),
    headers: { 'User-Agent': 'CiYuVocabulary/1.0', ...(options.headers || {}) }
  });
  if (!response.ok) throw new Error(`词典服务返回 ${response.status}`);
  return response.json();
}

function parseYoudao(data, word) {
  const result = { examples: [], phrases: [], grammar: [], source: '有道词典在线补充' };
  const simple = data.simple?.word?.[0] || data.ec?.word?.[0] || {};
  result.phonetic = simple.ukphone || simple.usphone || '';
  result.audioUk = simple.ukspeech ? `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(simple.ukspeech)}` : youdaoAudio(word, 1);
  result.audioUs = simple.usspeech ? `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(simple.usspeech)}` : youdaoAudio(word, 2);
  const examTypes = data.ec?.exam_type || [];
  result.tags = examTypes.filter(x => /^CET[46]$/i.test(x)).map(x => x.toLowerCase()).join(' ');
  const translations = [];
  for (const item of data.ec?.word?.[0]?.trs || []) {
    for (const tr of item.tr || []) {
      const text = tr.l?.i?.join?.('') || tr.l?.i || '';
      if (text) translations.push(stripHtml(text));
    }
  }
  result.translation = translations.join('\n');
  const definitions = [];
  for (const group of data.ee?.word?.trs || []) {
    for (const tr of group.tr || []) {
      const text = tr.l?.i;
      if (text) definitions.push(`${group.pos || ''} ${stripHtml(text)}`.trim());
      const example = tr.exam?.i?.f?.l?.[0]?.i;
      if (example) result.examples.push({ en: stripHtml(example), zh: '' });
    }
  }
  result.definition = definitions.slice(0, 10).join('\n');
  for (const pair of data.blng_sents_part?.['sentence-pair'] || []) {
    if (pair.sentence) result.examples.push({ en: stripHtml(pair.sentence), zh: stripHtml(pair['sentence-translation'] || '') });
  }
  for (const item of data.individual?.pastExamSents || []) {
    if (item.en) result.examples.push({ en: stripHtml(item.en), zh: stripHtml(item.zh || ''), source: stripHtml(item.source || '') });
  }
  for (const item of data.phrs?.phrs || []) {
    const en = item.phr?.headword?.l?.i;
    const zh = item.phr?.trs?.map(x => x.tr?.l?.i).filter(Boolean).join('；');
    if (en) result.phrases.push({ en: stripHtml(en), zh: stripHtml(zh || '') });
  }
  for (const item of data.individual?.idiomatic || []) {
    if (item.colloc?.en) {
      result.phrases.push({ en: stripHtml(item.colloc.en), zh: stripHtml(item.colloc.zh || '') });
      for (const sentence of item.sents || []) result.examples.push({ en: stripHtml(sentence.en), zh: stripHtml(sentence.zh || '') });
    }
  }
  for (const item of data.individual?.highExpression || []) {
    if (item.expression?.en) result.phrases.push({ en: stripHtml(item.expression.en), zh: stripHtml(item.expression.zh || '') });
  }
  for (const item of data.individual?.anagram?.wfs || []) {
    if (item.name && item.value) result.grammar.push({ name: item.name, value: item.value });
  }
  return result;
}

function parseFreeDictionary(data) {
  const result = { examples: [], phrases: [], grammar: [], source: 'Free Dictionary API' };
  if (!Array.isArray(data) || !data[0]) return result;
  result.phonetic = data[0].phonetic || data[0].phonetics?.find(x => x.text)?.text || '';
  const freeAudio = data[0].phonetics?.find(x => x.audio)?.audio || '';
  result.audioUk = freeAudio.startsWith('//') ? `https:${freeAudio}` : freeAudio;
  const definitions = [];
  for (const entry of data) {
    for (const meaning of entry.meanings || []) {
      for (const definition of (meaning.definitions || []).slice(0, 4)) {
        definitions.push(`${meaning.partOfSpeech || ''}. ${definition.definition || ''}`.trim());
        if (definition.example) result.examples.push({ en: definition.example, zh: '' });
      }
    }
  }
  result.definition = definitions.slice(0, 12).join('\n');
  return result;
}

function parseOxford(data) {
  const result = { examples: [], phrases: [], grammar: [], source: 'Oxford Dictionaries API' };
  const definitions = [];
  for (const entry of data.results || []) {
    for (const lexical of entry.lexicalEntries || []) {
      const pos = lexical.lexicalCategory?.text || lexical.lexicalCategory?.id || '';
      for (const sub of lexical.entries || []) {
        for (const pronunciation of sub.pronunciations || []) {
          if (!result.phonetic && pronunciation.phoneticSpelling) result.phonetic = pronunciation.phoneticSpelling;
          if (!result.audioUk && pronunciation.audioFile) result.audioUk = pronunciation.audioFile;
        }
        for (const sense of sub.senses || []) {
          for (const definition of sense.definitions || []) definitions.push(`${pos}. ${definition}`.trim());
          for (const example of sense.examples || []) result.examples.push({ en: example.text || '', zh: '' });
          for (const feature of sense.grammaticalFeatures || []) {
            result.grammar.push({ name: feature.text || feature.id, value: feature.type || '' });
          }
        }
      }
      for (const phrase of lexical.phrases || []) {
        if (phrase.text) result.phrases.push({ en: phrase.text, zh: '' });
      }
    }
  }
  result.definition = definitions.join('\n');
  return result;
}

async function enrichWord(id) {
  const current = db.prepare('SELECT * FROM words WHERE id = ?').get(id);
  if (!current) throw new Error('单词不存在');
  const errors = [];
  const requests = [
    fetchJson(`https://dict.youdao.com/jsonapi?q=${encodeURIComponent(current.normalized)}`)
      .then(data => mergeWord(id, parseYoudao(data, current.normalized)))
      .catch(error => errors.push(`有道：${error.message}`)),
    fetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(current.normalized)}`)
      .then(data => mergeWord(id, parseFreeDictionary(data)))
      .catch(error => errors.push(`Free Dictionary：${error.message}`))
  ];
  if (settings.oxfordAppId && settings.oxfordAppKey) {
    try {
      const appId = safeStorage.decryptString(Buffer.from(settings.oxfordAppId, 'base64')).toString('utf8');
      const appKey = safeStorage.decryptString(Buffer.from(settings.oxfordAppKey, 'base64')).toString('utf8');
      requests.push(fetchJson(`https://od-api.oxforddictionaries.com/api/v2/words/en-gb?q=${encodeURIComponent(current.normalized)}`, {
        headers: { app_id: appId, app_key: appKey }
      }).then(data => mergeWord(id, parseOxford(data))).catch(error => errors.push(`Oxford：${error.message}`)));
    } catch (error) { errors.push(`Oxford 凭据读取失败：${error.message}`); }
  }
  await Promise.all(requests);
  const latest = db.prepare('SELECT * FROM words WHERE id = ?').get(id);
  if (!latest) return { word: null, warning: '' };
  const hasOnlineData = parseJson(latest.examples).length || parseJson(latest.phrases).length || latest.audio_uk;
  if (!hasOnlineData && errors.length) {
    mergeWord(id, {}, 'offline');
    return { word: rowToWord(db.prepare('SELECT * FROM words WHERE id = ?').get(id)), warning: '网络词典暂不可用，已保留本地释义。' };
  }
  mergeWord(id, {}, 'ready');
  return { word: rowToWord(db.prepare('SELECT * FROM words WHERE id = ?').get(id)), warning: errors.length === requests.length ? '部分在线内容未能更新。' : '' };
}

function listWords(options = {}) {
  const clauses = [];
  const params = [];
  if (options.date) { clauses.push('input_date = ?'); params.push(options.date); }
  if (options.weekKey) {
    const range = weekRange(options.weekKey);
    clauses.push('input_date BETWEEN ? AND ?'); params.push(range.start, range.end);
  }
  if (options.query) {
    clauses.push('(word LIKE ? OR translation LIKE ?)'); params.push(`%${options.query}%`, `%${options.query}%`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(options.limit) || 500, 1), 2000);
  return db.prepare(`SELECT * FROM words ${where} ORDER BY created_at DESC LIMIT ${limit}`).all(...params).map(rowToWord);
}

function dashboard() {
  const now = new Date();
  const weekStart = today(mondayOf(now));
  const dates = db.prepare('SELECT DISTINCT input_date FROM words ORDER BY input_date DESC').all().map(x => x.input_date);
  let streak = 0;
  let cursor = new Date(now);
  if (!dates.includes(today(cursor))) cursor = addDays(cursor, -1);
  while (dates.includes(today(cursor))) { streak += 1; cursor = addDays(cursor, -1); }
  return {
    today: today(now),
    todayCount: db.prepare('SELECT COUNT(*) AS n FROM words WHERE input_date = ?').get(today(now)).n,
    weekCount: db.prepare('SELECT COUNT(*) AS n FROM words WHERE input_date >= ?').get(weekStart).n,
    totalCount: db.prepare('SELECT COUNT(*) AS n FROM words').get().n,
    uniqueCount: db.prepare('SELECT COUNT(DISTINCT normalized) AS n FROM words').get().n,
    streak,
    dictionaryCount: dictionaryDb ? dictionaryDb.prepare('SELECT COUNT(*) AS n FROM entries').get().n : 0,
    oxfordCount: oxfordDb ? oxfordDb.prepare('SELECT COUNT(*) AS n FROM entries').get().n : 0
  };
}

function escapeHtml(value = '') {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function generateWeeklySummary(weekKey) {
  const range = weekRange(weekKey);
  const words = listWords({ weekKey, limit: 2000 }).reverse();
  if (!words.length) return null;
  const [year, week] = weekKey.split('-W');
  const base = `${year}年第${Number(week)}周_${range.start}_至_${range.end}`;
  const htmlPath = path.join(weeklyDir, `${base}.html`);
  const csvPath = path.join(weeklyDir, `${base}.csv`);
  const dayCounts = {};
  for (const word of words) dayCounts[word.input_date] = (dayCounts[word.input_date] || 0) + 1;
  const cards = words.map((item, index) => `<article class="word"><div class="title"><span>${index + 1}. ${escapeHtml(item.word)}</span><small>${escapeHtml(item.input_date)}</small></div><div class="phonetic">/${escapeHtml(item.phonetic || '暂无音标')}/</div><p>${escapeHtml(item.translation || '暂无中文释义').replace(/\n/g, '<br>')}</p>${item.phrases.length ? `<h4>常用短语</h4><ul>${item.phrases.slice(0, 5).map(x => `<li>${escapeHtml(x.en)} — ${escapeHtml(x.zh)}</li>`).join('')}</ul>` : ''}${item.examples.length ? `<h4>例句</h4><ul>${item.examples.slice(0, 3).map(x => `<li>${escapeHtml(x.en)}${x.zh ? `<br><span>${escapeHtml(x.zh)}</span>` : ''}</li>`).join('')}</ul>` : ''}${item.notes ? `<h4>我的笔记</h4><p>${escapeHtml(item.notes)}</p>` : ''}</article>`).join('');
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${base}</title><style>body{max-width:1000px;margin:40px auto;padding:0 28px;color:#24352e;font:15px/1.75 "Microsoft YaHei",sans-serif;background:#f7f8f5}header{padding:32px;background:#315c4b;color:white;border-radius:18px}h1{margin:0 0 8px}h4{margin:14px 0 4px;color:#527464}.stats{display:flex;gap:12px;flex-wrap:wrap;margin:20px 0}.stats span{background:#e6eee9;padding:6px 14px;border-radius:20px}.word{background:white;padding:24px;margin:16px 0;border-radius:14px;break-inside:avoid;box-shadow:0 2px 12px #223b2d0c}.title{display:flex;justify-content:space-between;font-size:22px;font-weight:700}.title small{font-size:13px;color:#829088}.phonetic{color:#718078}li span{color:#66756e}footer{text-align:center;color:#829088;padding:24px}@media print{body{background:white;margin:0}.word{box-shadow:none;border:1px solid #dde4df}header{border-radius:0}}</style></head><body><header><h1>一周生词合集 · 第${Number(week)}周</h1><div>${range.start} 至 ${range.end} · 共 ${words.length} 条记录</div></header><div class="stats">${Object.entries(dayCounts).sort().map(([date, count]) => `<span>${date}：${count} 词</span>`).join('')}</div>${cards}<footer>由词屿 · 背单词自动生成于 ${new Date().toLocaleString('zh-CN')}</footer></body></html>`;
  fs.writeFileSync(htmlPath, html, 'utf8');
  const csvRows = [['录入日期', '单词', '音标', '中文释义', '英文释义', '四六级标签', '词形与语法', '常用短语', '例句', '我的笔记']];
  for (const item of words) {
    csvRows.push([item.input_date, item.word, item.phonetic, item.translation, item.definition, item.tags,
      item.grammar.map(x => `${x.name}:${x.value}`).join('；'), item.phrases.map(x => `${x.en} ${x.zh}`).join('；'),
      item.examples.map(x => `${x.en} ${x.zh}`).join('\n'), item.notes]);
  }
  fs.writeFileSync(csvPath, '\ufeff' + csvRows.map(row => row.map(csvCell).join(',')).join('\r\n'), 'utf8');
  const createdAt = new Date().toISOString();
  db.prepare(`INSERT INTO weekly_summaries(week_key,start_date,end_date,word_count,created_at,html_path,csv_path)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(week_key) DO UPDATE SET word_count=excluded.word_count,created_at=excluded.created_at,
    html_path=excluded.html_path,csv_path=excluded.csv_path`).run(weekKey, range.start, range.end, words.length, createdAt, htmlPath, csvPath);
  return { weekKey, ...range, wordCount: words.length, createdAt, htmlPath, csvPath };
}

function getWeeks() {
  const dates = db.prepare('SELECT DISTINCT input_date FROM words ORDER BY input_date DESC').all();
  const map = new Map();
  for (const { input_date } of dates) {
    const date = new Date(`${input_date}T12:00:00`);
    const key = weekKeyOf(date);
    if (!map.has(key)) map.set(key, { weekKey: key, ...weekRange(key), wordCount: 0, exported: false });
  }
  for (const [key, item] of map) {
    const range = weekRange(key);
    item.wordCount = db.prepare('SELECT COUNT(*) AS n FROM words WHERE input_date BETWEEN ? AND ?').get(range.start, range.end).n;
  }
  for (const row of db.prepare('SELECT * FROM weekly_summaries').all()) {
    if (map.has(row.week_key)) Object.assign(map.get(row.week_key), { exported: true, wordCount: row.word_count, htmlPath: row.html_path, csvPath: row.csv_path, createdAt: row.created_at });
  }
  return [...map.values()].sort((a, b) => b.weekKey.localeCompare(a.weekKey));
}

function checkWeeklySummary() {
  const generated = [];
  const previous = addDays(mondayOf(new Date()), -7);
  const previousKey = weekKeyOf(previous);
  const exists = db.prepare('SELECT 1 FROM weekly_summaries WHERE week_key = ?').get(previousKey);
  if (!exists && generateWeeklySummary(previousKey)) generated.push(previousKey);
  const day = new Date().getDay();
  if (day === 0 || day === 6) {
    const key = weekKeyOf(new Date());
    if (generateWeeklySummary(key)) generated.push(key);
  }
  return generated;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    title: '词屿 · 背单词',
    icon: isDev ? path.join(__dirname, 'resources', 'icon.png') : path.join(process.resourcesPath, 'icon.png'),
    backgroundColor: '#f5f6f2',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

ipcMain.handle('dashboard', () => dashboard());
ipcMain.handle('add-words', async (_event, input) => {
  const items = String(input || '').split(/[\n,，;；]+/).map(x => x.trim()).filter(Boolean);
  if (!items.length) throw new Error('请先输入单词');
  if (items.length > 100) throw new Error('一次最多录入 100 个单词');
  const added = [];
  const duplicates = [];
  for (const item of items) {
    if (item.length > 100 || !/[a-zA-Z]/.test(item)) continue;
    const word = item.replace(/\s+/g, ' ');
    const normalized = normalizeWord(word);
    const date = today();
    const existing = db.prepare('SELECT * FROM words WHERE normalized = ? AND input_date = ?').get(normalized, date);
    if (existing) { duplicates.push(rowToWord(existing)); continue; }
    const now = new Date().toISOString();
    const result = db.prepare('INSERT INTO words(word,normalized,input_date,created_at,updated_at,lookup_state) VALUES(?,?,?,?,?,?)')
      .run(word, normalized, date, now, now, 'pending');
    const id = Number(result.lastInsertRowid);
    const local = localLookup(normalized);
    if (local) mergeWord(id, local, 'local');
    const oxford = oxfordLookup(normalized);
    if (oxford) mergeWord(id, oxford, 'local');
    added.push(rowToWord(db.prepare('SELECT * FROM words WHERE id = ?').get(id)));
  }
  return { added, duplicates };
});
ipcMain.handle('enrich-word', (_event, id) => enrichWord(Number(id)));
ipcMain.handle('get-word', (_event, id) => rowToWord(db.prepare('SELECT * FROM words WHERE id = ?').get(Number(id))));
ipcMain.handle('list-words', (_event, options) => listWords(options || {}));
ipcMain.handle('review-dates', () => ({
  today: today(),
  dates: db.prepare('SELECT input_date AS date, COUNT(*) AS count FROM words GROUP BY input_date ORDER BY input_date DESC').all()
}));
ipcMain.handle('review-words', (_event, date) =>
  db.prepare('SELECT word, translation, definition FROM words WHERE input_date = ? ORDER BY id').all(date)
);
ipcMain.handle('review-pool', () => db.prepare(`
  SELECT word, translation, definition FROM words
  WHERE translation <> '' OR definition <> ''
  ORDER BY id DESC
`).all());
ipcMain.handle('delete-word', (_event, id) => { db.prepare('DELETE FROM words WHERE id = ?').run(Number(id)); return true; });
ipcMain.handle('update-word', (_event, id, changes) => {
  const allowed = { notes: String(changes.notes ?? ''), status: ['new', 'learning', 'mastered'].includes(changes.status) ? changes.status : 'new' };
  db.prepare('UPDATE words SET notes=?,status=?,updated_at=? WHERE id=?').run(allowed.notes, allowed.status, new Date().toISOString(), Number(id));
  return rowToWord(db.prepare('SELECT * FROM words WHERE id = ?').get(Number(id)));
});
ipcMain.handle('get-weeks', () => getWeeks());
ipcMain.handle('generate-week', (_event, key) => generateWeeklySummary(key));
ipcMain.handle('open-path', async (_event, target) => {
  if (!target || !path.resolve(target).startsWith(path.resolve(dataDir))) throw new Error('只能打开学习数据目录内的文件');
  return shell.openPath(target);
});
ipcMain.handle('open-data-folder', () => shell.openPath(dataDir));
ipcMain.handle('get-settings', () => ({
  dataDir,
  hasOxfordCredentials: Boolean(settings.oxfordAppId && settings.oxfordAppKey),
  dictionaryAvailable: Boolean(dictionaryDb),
  oxford10Available: Boolean(oxfordDb),
  oxford10Count: oxfordDb ? oxfordDb.prepare('SELECT COUNT(*) AS n FROM entries').get().n : 0
}));
ipcMain.handle('save-oxford-settings', (_event, credentials) => {
  const appId = String(credentials.appId || '').trim();
  const appKey = String(credentials.appKey || '').trim();
  if (!appId || !appKey) throw new Error('请填写完整的 Oxford App ID 和 App Key');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法安全保存凭据');
  settings.oxfordAppId = safeStorage.encryptString(appId).toString('base64');
  settings.oxfordAppKey = safeStorage.encryptString(appKey).toString('base64');
  saveSettingsFile();
  return true;
});
ipcMain.handle('clear-oxford-settings', () => {
  delete settings.oxfordAppId; delete settings.oxfordAppKey; saveSettingsFile(); return true;
});
ipcMain.handle('export-backup', async () => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '备份全部学习数据', defaultPath: path.join(installDir, `背单词备份_${today()}.json`),
    filters: [{ name: 'JSON 备份', extensions: ['json'] }]
  });
  if (result.canceled || !result.filePath) return null;
  const words = db.prepare('SELECT * FROM words ORDER BY created_at').all().map(rowToWord);
  fs.writeFileSync(result.filePath, JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), words }, null, 2), 'utf8');
  return result.filePath;
});

app.whenReady().then(() => {
  initDatabase();
  loadSettings();
  createWindow();
  let generated = [];
  try { generated = checkWeeklySummary(); } catch (error) { console.error('周合集生成失败', error); }
  mainWindow.webContents.once('did-finish-load', () => {
    if (generated.length) mainWindow.webContents.send('weekly-generated', generated);
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { try { db?.close(); dictionaryDb?.close(); oxfordDb?.close(); } catch {} });
