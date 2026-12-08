const state = { todayWords: [], selectedId: null, currentView: 'today', enrichQueue: [], enriching: 0, deleting: false };
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const escapeHtml = (value = '') => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');

function toast(message, type = 'success', duration = 3200) {
  const element = document.createElement('div');
  element.className = `toast ${type}`;
  element.textContent = message;
  $('#toast-container').appendChild(element);
  setTimeout(() => element.remove(), duration);
}

function formatChineseDate(dateString) {
  const date = dateString ? new Date(`${dateString}T12:00:00`) : new Date();
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(date);
}

function firstLine(value = '') { return String(value).split('\n').filter(Boolean)[0] || ''; }
function statusLabel(status) { return { new: '新词', learning: '学习中', mastered: '已掌握' }[status] || '新词'; }

async function refreshDashboard() {
  const data = await window.api.dashboard();
  $('#today-date').textContent = formatChineseDate(data.today);
  $('#stat-today').textContent = data.todayCount;
  $('#stat-week').textContent = data.weekCount;
  $('#stat-total').textContent = data.totalCount;
  $('#stat-unique').textContent = data.uniqueCount;
  $('#streak-number').textContent = data.streak;
  $('#nav-today-count').textContent = data.todayCount;
  $('#today-list-count').textContent = `${data.todayCount} 个`;
}

function renderTodayList() {
  const container = $('#today-list');
  if (!state.todayWords.length) {
    container.innerHTML = '<div class="empty-state"><p>今天还没有记录。<br>遇到的第一个生词，就写在上面吧。</p></div>';
    return;
  }
  container.innerHTML = state.todayWords.map(item => `<div class="word-list-item ${item.id === state.selectedId ? 'active' : ''}" data-id="${item.id}">
    <i class="lookup-dot ${item.lookup_state}" title="${item.lookup_state === 'offline' ? '离线内容' : item.lookup_state === 'ready' ? '词典已补全' : '正在查询'}"></i>
    <div class="word-main"><strong>${escapeHtml(item.word)}</strong><p>${escapeHtml(firstLine(item.translation) || '正在等待词典释义…')}</p></div>
    <button class="mini-audio" data-audio-id="${item.id}" title="播放发音"><svg><use href="#i-volume"/></svg></button>
  </div>`).join('');
}

async function loadToday(preferId = null) {
  state.todayWords = await window.api.listWords({ date: new Date().toLocaleDateString('en-CA') });
  if (preferId) state.selectedId = preferId;
  renderTodayList();
  if (state.selectedId && state.todayWords.some(x => x.id === state.selectedId)) await selectWord(state.selectedId, false);
  await refreshDashboard();
}

async function selectWord(id, rerenderList = true) {
  state.selectedId = Number(id);
  const word = await window.api.getWord(id);
  if (!word) return;
  if (rerenderList) renderTodayList();
  renderWordDetail(word, $('#word-detail'));
  $('#word-detail').classList.remove('empty-detail');
}

function renderWordDetail(word, container, modal = false) {
  const tags = [];
  const tagText = String(word.tags || '').toLowerCase();
  if (tagText.includes('cet4')) tags.push('<span class="tag exam">CET-4 四级</span>');
  if (tagText.includes('cet6')) tags.push('<span class="tag exam">CET-6 六级</span>');
  if (word.oxford10) tags.push('<span class="tag oxford">牛津高阶 · 第10版</span>');
  if (word.oxford) tags.push('<span class="tag oxford">Oxford 3000</span>');
  tags.push(`<span class="tag">${escapeHtml(word.input_date)} 录入</span>`);
  const grammar = word.grammar?.length ? `<div class="grammar-chips">${word.grammar.map(x => `<span class="grammar-chip"><b>${escapeHtml(x.name)}</b>${escapeHtml(x.value)}</span>`).join('')}</div>` : '<span class="no-content">暂无词形或语法信息</span>';
  const phrases = word.phrases?.length ? word.phrases.map(x => `<div class="phrase-row"><strong>${escapeHtml(x.en)}</strong><span>${escapeHtml(x.zh || '暂无中文翻译')}</span></div>`).join('') : '<span class="no-content">联网查询后将在这里显示常用短语</span>';
  const examples = word.examples?.length ? word.examples.map(x => `<div class="example-item"><p>${escapeHtml(x.en)}</p>${x.zh ? `<span>${escapeHtml(x.zh)}</span>` : ''}${x.source ? `<small>${escapeHtml(x.source)}</small>` : ''}</div>`).join('') : '<span class="no-content">暂无可显示例句，可点击右上角刷新重试</span>';
  container.innerHTML = `<div class="detail-top"><div><h2 class="word-title">${escapeHtml(word.word)}</h2><div class="phonetic">${word.phonetic ? `/ ${escapeHtml(word.phonetic)} /` : '暂无音标'}</div></div><div class="detail-actions">
    <button class="icon-button" data-refresh="${word.id}" title="重新联网查询"><svg><use href="#i-refresh"/></svg></button>
    <button class="icon-button danger" data-delete="${word.id}" title="删除这条记录"><svg><use href="#i-trash"/></svg></button></div></div>
    <div class="tags">${tags.join('')}</div>
    <div class="pronunciation-row"><button class="audio-button" data-pronounce="${word.id}" data-accent="uk"><svg><use href="#i-volume"/></svg>英式发音</button><button class="audio-button" data-pronounce="${word.id}" data-accent="us"><svg><use href="#i-volume"/></svg>美式发音</button></div>
    ${word.lookup_state === 'pending' || word.lookup_state === 'local' ? '<div class="lookup-message">正在联网补充例句、短语和发音…</div>' : word.lookup_state === 'offline' ? '<div class="lookup-message">当前为离线释义，联网后可点击刷新补全</div>' : ''}
    <section class="detail-section"><h3>${word.oxford10 ? '牛津高阶 · 中文释义' : '中文释义'}</h3><p class="translation-text">${escapeHtml(word.translation || '本地词库未收录，请联网查询或检查拼写')}</p></section>
    ${word.definition ? `<section class="detail-section"><h3>${word.oxford10 ? '牛津高阶 · 英文释义' : '英文释义'}</h3><p class="definition-text">${escapeHtml(word.definition)}</p></section>` : ''}
    <section class="detail-section"><h3>词形与语法</h3>${grammar}</section>
    <section class="detail-section"><h3>常用短语与搭配</h3>${phrases}</section>
    <section class="detail-section"><h3>例句</h3>${examples}</section>
    <section class="detail-section"><h3>我的笔记</h3><textarea class="notes-area" data-notes="${word.id}" placeholder="记下易混点、记忆方法或自己的例句…">${escapeHtml(word.notes || '')}</textarea><div class="status-row"><select class="status-select" data-status="${word.id}"><option value="new" ${word.status === 'new' ? 'selected' : ''}>新词</option><option value="learning" ${word.status === 'learning' ? 'selected' : ''}>学习中</option><option value="mastered" ${word.status === 'mastered' ? 'selected' : ''}>已掌握</option></select><small class="no-content">笔记在失焦时自动保存</small></div></section>
    <div class="entry-foot"><span>来源：${escapeHtml(word.source || '等待查询')}</span><span>${escapeHtml(statusLabel(word.status))}</span></div>`;
}

async function playPronunciation(id, accent = 'uk') {
  const word = await window.api.getWord(id);
  if (!word) return;
  const url = accent === 'us' ? (word.audio_us || word.audio_uk) : (word.audio_uk || word.audio_us);
  if (url) {
    try {
      const audio = new Audio(url);
      audio.onerror = () => speakWord(word.word, accent);
      await audio.play();
      return;
    } catch { /* 使用系统语音回退 */ }
  }
  speakWord(word.word, accent);
}

function speakWord(word, accent) {
  if (!('speechSynthesis' in window)) { toast('当前无法播放发音，请联网后重试', 'warning'); return; }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(word);
  utterance.lang = accent === 'us' ? 'en-US' : 'en-GB';
  utterance.rate = 0.86;
  window.speechSynthesis.speak(utterance);
}

function queueEnrich(id) {
  if (!state.enrichQueue.includes(id)) state.enrichQueue.push(id);
  processEnrichQueue();
}

async function processEnrichQueue() {
  while (state.enriching < 2 && state.enrichQueue.length) {
    const id = state.enrichQueue.shift();
    state.enriching += 1;
    window.api.enrichWord(id).then(async result => {
      if (!result?.word) return;
      const index = state.todayWords.findIndex(x => x.id === id);
      if (index >= 0) { state.todayWords[index] = result.word; renderTodayList(); }
      if (state.selectedId === id && state.currentView === 'today') renderWordDetail(result.word, $('#word-detail'));
      if (result.warning) toast(`${result.word.word}：${result.warning}`, 'warning', 4200);
    }).catch(error => toast(`在线查询失败：${error.message}`, 'error')).finally(() => {
      state.enriching -= 1;
      processEnrichQueue();
    });
  }
}

async function addWords() {
  const input = $('#word-input');
  const value = input.value.trim();
  if (!value) { toast('请先输入要记录的单词', 'warning'); input.focus(); return; }
  const button = $('#add-button');
  button.disabled = true;
  button.textContent = '正在保存…';
  try {
    const result = await window.api.addWords(value);
    if (!result.added.length && !result.duplicates.length) { toast('没有识别到有效英文单词', 'warning'); return; }
    input.value = '';
    input.style.height = 'auto';
    const latest = result.added[result.added.length - 1] || result.duplicates[result.duplicates.length - 1];
    await loadToday(latest?.id);
    result.added.forEach(item => queueEnrich(item.id));
    if (result.added.length) toast(`已保存 ${result.added.length} 个单词，正在补全词典内容`);
    if (result.duplicates.length) toast(`${result.duplicates.length} 个单词今天已记录，未重复添加`, 'warning');
  } catch (error) { toast(error.message, 'error'); }
  finally { button.disabled = false; button.innerHTML = '<svg><use href="#i-plus"/></svg>保存并查询'; input.focus(); }
}

async function deleteWord(id) {
  if (state.deleting) return;
  state.deleting = true;
  try {
    const word = await window.api.getWord(id);
    if (!word) return;
    const dialog = $('#delete-dialog');
    $('#delete-message').textContent = `确定删除“${word.word}”的这条学习记录吗？`;
    dialog.returnValue = 'cancel';
    dialog.showModal();
    await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    if (dialog.returnValue !== 'delete') return;

    await window.api.deleteWord(id);
    state.enrichQueue = state.enrichQueue.filter(queuedId => queuedId !== Number(id));
    if (state.selectedId === Number(id)) {
      state.selectedId = null;
      $('#word-detail').innerHTML = '<div class="empty-state"><div class="empty-book"><svg><use href="#i-book"/></svg></div><h3>选择一个单词</h3><p>点击左侧词单查看完整学习卡片。</p></div>';
      $('#word-detail').classList.add('empty-detail');
    }
    closeModal();
    await loadToday();
    if (state.currentView === 'history') await loadHistory();
    if (state.currentView === 'weeks') await loadWeeks();
    toast('记录已删除');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    state.deleting = false;
    if (state.currentView === 'today') $('#word-input').focus();
  }
}

async function saveWordChanges(target) {
  const id = Number(target.dataset.notes || target.dataset.status);
  const word = await window.api.getWord(id);
  if (!word) return;
  const scope = target.closest('.detail-panel,.modal-card') || document;
  await window.api.updateWord(id, {
    notes: scope.querySelector(`[data-notes="${id}"]`)?.value ?? word.notes,
    status: scope.querySelector(`[data-status="${id}"]`)?.value ?? word.status
  });
  toast('笔记与学习状态已保存');
}

async function loadHistory() {
  const query = $('#history-search').value.trim();
  const date = $('#history-date').value;
  const words = await window.api.listWords({ query, date, limit: 2000 });
  $('#archive-summary').textContent = `找到 ${words.length} 条记录${date ? ` · ${date}` : ' · 按录入日期分组'}`;
  if (!words.length) { $('#history-list').innerHTML = '<div class="empty-state"><h3>没有找到记录</h3><p>换个日期或关键词试试。</p></div>'; return; }
  const groups = new Map();
  for (const word of words) { if (!groups.has(word.input_date)) groups.set(word.input_date, []); groups.get(word.input_date).push(word); }
  $('#history-list').innerHTML = [...groups.entries()].map(([day, items]) => `<section class="history-group"><div class="history-date">${formatChineseDate(day)}<span>${items.length} 个生词</span></div>${items.map(item => `<div class="history-row" data-history-id="${item.id}"><div class="history-word"><strong>${escapeHtml(item.word)}</strong><small>${escapeHtml(item.phonetic ? `/${item.phonetic}/` : '')}</small></div><div class="history-translation">${escapeHtml(firstLine(item.translation) || '暂无释义')}</div><div class="history-actions"><span class="tag">${escapeHtml(statusLabel(item.status))}</span><button class="icon-button" data-pronounce="${item.id}" data-accent="uk"><svg><use href="#i-volume"/></svg></button></div></div>`).join('')}</section>`).join('');
}

async function openWordModal(id) {
  const word = await window.api.getWord(id);
  if (!word) return;
  renderWordDetail(word, $('#modal-content'), true);
  $('#modal').classList.remove('hidden');
}

async function loadWeeks() {
  const weeks = await window.api.getWeeks();
  if (!weeks.length) { $('#weeks-list').innerHTML = '<div class="empty-state"><h3>还没有可汇总的词单</h3><p>录入生词后，这里会按周自动整理。</p></div>'; return; }
  $('#weeks-list').innerHTML = weeks.map(week => `<article class="week-card">${week.exported ? '<span class="export-badge">已生成文件</span>' : ''}<div class="week-number">${escapeHtml(week.weekKey)}</div><h2>第 ${Number(week.weekKey.split('-W')[1])} 周生词合集</h2><div class="week-range">${week.start} — ${week.end}</div><div class="week-count"><strong>${week.wordCount}</strong><span>条学习记录</span></div><div class="week-actions"><button class="primary-button" data-view-week="${week.weekKey}">查看合集</button><button class="secondary-button" data-export-week="${week.weekKey}"><svg><use href="#i-download"/></svg>${week.exported ? '重新生成' : '生成文件'}</button>${week.exported ? `<button class="icon-button" data-open-file="${escapeHtml(week.htmlPath)}" title="打开 HTML 合集"><svg><use href="#i-folder"/></svg></button>` : ''}</div></article>`).join('');
}

async function exportWeek(key, showMessage = true) {
  const result = await window.api.generateWeek(key);
  if (!result) { toast('这一周没有单词记录', 'warning'); return null; }
  if (showMessage) toast(`周合集已生成：${result.wordCount} 条记录`);
  await loadWeeks();
  return result;
}

async function openWeekModal(key) {
  const [words, weeks] = await Promise.all([window.api.listWords({ weekKey: key, limit: 2000 }), window.api.getWeeks()]);
  const week = weeks.find(x => x.weekKey === key);
  if (!week) return;
  $('#modal-content').innerHTML = `<div class="modal-week-header"><h2>第 ${Number(key.split('-W')[1])} 周生词合集</h2><p>${week.start} 至 ${week.end} · 共 ${words.length} 条记录</p><div class="button-row"><button class="secondary-button" data-export-week="${key}"><svg><use href="#i-download"/></svg>生成 / 更新合集文件</button>${week.exported ? `<button class="secondary-button" data-open-file="${escapeHtml(week.htmlPath)}">打开 HTML</button><button class="secondary-button" data-open-file="${escapeHtml(week.csvPath)}">打开 CSV</button>` : ''}</div></div>${words.reverse().map((item, index) => `<article class="modal-word"><h3>${index + 1}. ${escapeHtml(item.word)}</h3><div class="modal-phonetic">${escapeHtml(item.phonetic ? `/${item.phonetic}/` : '')} · ${item.input_date}</div><p>${escapeHtml(item.translation || '暂无释义')}</p>${item.phrases.length ? `<ul>${item.phrases.slice(0, 4).map(x => `<li>${escapeHtml(x.en)} — ${escapeHtml(x.zh)}</li>`).join('')}</ul>` : ''}${item.examples.length ? `<ul>${item.examples.slice(0, 2).map(x => `<li>${escapeHtml(x.en)}${x.zh ? `<br>${escapeHtml(x.zh)}` : ''}</li>`).join('')}</ul>` : ''}</article>`).join('')}`;
  $('#modal').classList.remove('hidden');
}

async function loadSettings() {
  const settings = await window.api.getSettings();
  $('#data-path').textContent = settings.dataDir;
  $('#oxford-status').textContent = `${settings.oxford10Available ? `已载入牛津高阶第10版：${Number(settings.oxford10Count).toLocaleString()} 条正文。` : '未检测到牛津高阶离线库。'} ${settings.hasOxfordCredentials ? '已保存 Oxford API 凭据。' : '未配置可选的 Oxford API。'}`;
}

function closeModal() { $('#modal').classList.add('hidden'); $('#modal-content').innerHTML = ''; }

async function switchView(view) {
  state.currentView = view;
  $$('.nav-item').forEach(x => x.classList.toggle('active', x.dataset.view === view));
  $$('.view').forEach(x => x.classList.toggle('active', x.id === `view-${view}`));
  if (view === 'today') await loadToday();
  if (view === 'history') await loadHistory();
  if (view === 'review') await review.open();
  if (view === 'weeks') await loadWeeks();
  if (view === 'settings') await loadSettings();
}

function bindEvents() {
  $$('.nav-item').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
  review.bind();
  $('#add-button').addEventListener('click', addWords);
  $('#word-input').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); addWords(); } });
  $('#word-input').addEventListener('input', event => { event.target.style.height = 'auto'; event.target.style.height = `${Math.min(event.target.scrollHeight, 130)}px`; });
  $('#today-list').addEventListener('click', event => {
    const audio = event.target.closest('[data-audio-id]');
    if (audio) { event.stopPropagation(); playPronunciation(audio.dataset.audioId); return; }
    const item = event.target.closest('[data-id]'); if (item) selectWord(item.dataset.id);
  });
  document.addEventListener('click', async event => {
    const pronounce = event.target.closest('[data-pronounce]');
    if (pronounce) { event.stopPropagation(); await playPronunciation(pronounce.dataset.pronounce, pronounce.dataset.accent); return; }
    const refresh = event.target.closest('[data-refresh]');
    if (refresh) { refresh.disabled = true; queueEnrich(Number(refresh.dataset.refresh)); toast('正在重新查询在线词典'); setTimeout(() => { refresh.disabled = false; }, 1500); return; }
    const remove = event.target.closest('[data-delete]');
    if (remove) { await deleteWord(remove.dataset.delete); return; }
    const history = event.target.closest('[data-history-id]');
    if (history) { await openWordModal(history.dataset.historyId); return; }
    const viewWeek = event.target.closest('[data-view-week]');
    if (viewWeek) { await openWeekModal(viewWeek.dataset.viewWeek); return; }
    const exportButton = event.target.closest('[data-export-week]');
    if (exportButton) { exportButton.disabled = true; const key = exportButton.dataset.exportWeek; await exportWeek(key); exportButton.disabled = false; if (!$('#modal').classList.contains('hidden')) await openWeekModal(key); return; }
    const openFile = event.target.closest('[data-open-file]');
    if (openFile) { await window.api.openPath(openFile.dataset.openFile); return; }
  });
  document.addEventListener('change', async event => {
    if (event.target.matches('[data-notes],[data-status]')) await saveWordChanges(event.target);
  });
  let searchTimer;
  $('#history-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadHistory, 250); });
  $('#history-date').addEventListener('change', loadHistory);
  $('#history-all').addEventListener('click', () => { $('#history-date').value = ''; $('#history-search').value = ''; loadHistory(); });
  $('#modal-close').addEventListener('click', closeModal);
  $('.modal-backdrop').addEventListener('click', closeModal);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('#delete-dialog').open) closeModal();
  });
  $('#open-data').addEventListener('click', () => window.api.openDataFolder());
  $('#export-backup').addEventListener('click', async () => { const file = await window.api.exportBackup(); if (file) toast(`备份已保存：${file}`, 'success', 5000); });
  $('#save-oxford').addEventListener('click', async () => {
    try { await window.api.saveOxfordSettings({ appId: $('#oxford-id').value, appKey: $('#oxford-key').value }); $('#oxford-id').value = ''; $('#oxford-key').value = ''; await loadSettings(); toast('Oxford 凭据已加密保存'); } catch (error) { toast(error.message, 'error'); }
  });
  $('#clear-oxford').addEventListener('click', async () => { await window.api.clearOxfordSettings(); await loadSettings(); toast('已清除 Oxford 凭据'); });
}

async function init() {
  bindEvents();
  window.api.onWeeklyGenerated(weeks => toast(`已自动生成 ${weeks.length} 份周合集：${weeks.join('、')}`, 'success', 6000));
  await loadToday();
}

init().catch(error => toast(`软件初始化失败：${error.message}`, 'error', 10000));
