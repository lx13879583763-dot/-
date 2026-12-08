const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const packaged = process.argv.includes('--packaged');
const electron = packaged ? 'D:\\背单词\\背单词.exe' : path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const testData = packaged ? 'D:\\workbuddy\\tmp\\ciyu-packaged-test-data' : 'D:\\workbuddy\\tmp\\ciyu-test-data';
const screenshot = 'D:\\workbuddy\\tmp\\vocabulary-home.png';
fs.rmSync(testData, { recursive: true, force: true });
fs.mkdirSync(testData, { recursive: true });

const childEnv = { ...process.env, CIYU_DATA_DIR: testData };
if (process.argv.includes('--check-real-path')) delete childEnv.CIYU_DATA_DIR;
delete childEnv.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, packaged ? ['--remote-debugging-port=9333'] : ['.', '--remote-debugging-port=9333'], {
  cwd: packaged ? 'D:\\背单词' : root,
  env: childEnv,
  stdio: ['ignore', 'pipe', 'pipe']
});
let electronLog = '';
child.stdout.on('data', chunk => { electronLog += chunk; });
child.stderr.on('data', chunk => { electronLog += chunk; });

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const value = await check(); if (value) return value; } catch {}
    await delay(250);
  }
  throw new Error('等待测试条件超时');
}

let socket;
let sequence = 0;
const pending = new Map();
async function evaluate(expression) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}
async function value(expression) {
  const response = await evaluate(expression);
  if (response.result?.exceptionDetails) throw new Error(response.result.exceptionDetails.exception?.description || '页面表达式执行失败');
  return response.result?.result?.value;
}

(async () => {
  try {
    const pages = await waitFor(async () => {
      const response = await fetch('http://127.0.0.1:9333/json/list');
      const list = await response.json();
      return list.find(page => page.url.includes('renderer/index.html')) ? list : null;
    }, 60000);
    const page = pages.find(item => item.url.includes('renderer/index.html'));
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { resolve } = pending.get(message.id);
        pending.delete(message.id);
        resolve(message);
      }
    };
    await waitFor(() => value('Boolean(window.api && document.querySelector("#add-button"))'));
    if (process.argv.includes('--check-real-path')) {
      const settings = await value('window.api.getSettings()');
      assert.equal(settings.dataDir, 'D:\\背单词\\学习数据');
      assert(settings.oxford10Available && settings.dictionaryAvailable);
      console.log(JSON.stringify({ result: 'PASS', mode: 'real-data-path', ...settings }, null, 2));
      return;
    }
    await value('document.querySelector("#word-input").value="abandon\\nperceive";document.querySelector("#add-button").click();true');
    await waitFor(async () => (await value('window.api.listWords({date:new Date().toLocaleDateString("en-CA")})')).length === 2);
    await waitFor(async () => {
      const words = await value('window.api.listWords({date:new Date().toLocaleDateString("en-CA")})');
      return words.some(word => word.word === 'abandon' && (word.lookup_state === 'ready' || word.lookup_state === 'offline'));
    }, 40000);
    const words = await value('window.api.listWords({date:new Date().toLocaleDateString("en-CA")})');
    const abandon = words.find(word => word.word === 'abandon');
    const perceive = words.find(word => word.word === 'perceive');
    assert(abandon.translation.includes('遗弃'), '牛津高阶应返回中文双解释义');
    assert(abandon.oxford10, '应标记为牛津高阶第10版词条');
    assert(abandon.definition.includes('to leave somebody'), '应优先使用牛津高阶英文释义');
    assert(abandon.examples.some(example => example.zh && example.zh.includes('母亲')), '牛津例句应包含中文翻译');
    assert(abandon.tags.includes('cet4'), 'abandon 应带四级标签');
    assert(abandon.grammar.length > 0, '应返回词形或语法信息');
    assert(abandon.examples.length > 0, '联网后应返回例句');
    assert(abandon.phrases.length > 0, '联网后应返回短语');
    assert(abandon.audio_uk.length > 0, '应返回发音地址');
    await value(`window.api.updateWord(${abandon.id},{notes:"测试笔记：放弃",status:"learning"})`);
    assert.equal((await value(`window.api.getWord(${abandon.id})`)).notes, '测试笔记：放弃');
    const duplicate = await value('window.api.addWords("abandon")');
    assert.equal(duplicate.added.length, 0, '同一天重复录入不应新增');
    assert.equal(duplicate.duplicates.length, 1);
    const aliasResult = await value('window.api.addWords("perceived")');
    assert(aliasResult.added[0].oxford10 && aliasResult.added[0].translation.length > 0, '词形跳转应找到牛津正文');
    await value(`window.api.deleteWord(${aliasResult.added[0].id})`);
    const dashboard = await value('window.api.dashboard()');
    assert.equal(dashboard.todayCount, 2);
    assert.equal(dashboard.dictionaryCount, 770611);
    assert(dashboard.oxfordCount >= 69000, '最终程序应加载完整牛津离线库');
    const weekKey = (await value('window.api.getWeeks()'))[0].weekKey;
    const summary = await value(`window.api.generateWeek(${JSON.stringify(weekKey)})`);
    assert(summary && fs.existsSync(summary.htmlPath) && fs.existsSync(summary.csvPath), '周合集 HTML 和 CSV 应实际生成');
    assert.equal(summary.wordCount, 2);
    await value(`window.api.deleteWord(${perceive.id})`);
    assert.equal((await value('window.api.dashboard()')).todayCount, 1);
    await value(`document.querySelector('[data-id="${abandon.id}"]')?.click();true`);
    await delay(700);
    const captureId = ++sequence;
    const capture = await new Promise(resolve => {
      pending.set(captureId, { resolve, reject: resolve });
      socket.send(JSON.stringify({ id: captureId, method: 'Page.captureScreenshot', params: { format: 'png', captureBeyondViewport: false } }));
    });
    fs.writeFileSync(screenshot, Buffer.from(capture.result.data, 'base64'));
    console.log(JSON.stringify({
      result: 'PASS',
      dictionaryEntries: dashboard.dictionaryCount,
      oxfordEntries: dashboard.oxfordCount,
      localDefinition: abandon.translation.split('\n')[0],
      examples: abandon.examples.length,
      phrases: abandon.phrases.length,
      weeklyHtml: summary.htmlPath,
      weeklyCsv: summary.csvPath,
      screenshot
    }, null, 2));
  } catch (error) {
    console.error(error);
    console.error(electronLog.slice(-6000));
    process.exitCode = 1;
  } finally {
    try {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ id: ++sequence, method: 'Page.close' }));
        await delay(700);
      }
      socket?.close();
    } catch {}
    child.kill();
  }
})();
