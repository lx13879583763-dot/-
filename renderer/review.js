const review = (() => {
  let session = null;
  let setupRequest = 0;
  let starting = false;

  function show(panel) {
    for (const name of ['setup', 'quiz', 'summary']) {
      $(`#review-${name}`).classList.toggle('hidden', name !== panel);
    }
  }

  function focus(selector) {
    if (state.currentView === 'review') $(selector).focus();
  }

  async function open() {
    if (session || starting) return;
    show('setup');
    const request = ++setupRequest;
    const random = $('#review-mode').value === 'random';
    const select = $('#review-date');
    const start = $('#review-start');
    const status = $('#review-setup-status');
    const previous = select.value;
    $('#review-date-field').classList.toggle('hidden', random);
    $('#review-count-field').classList.toggle('hidden', !random);
    $('#review-count').disabled = !random;
    select.disabled = true;
    start.disabled = !random;
    if (random) {
      status.textContent = '从所有录入日期中随机抽取有可用释义的单词。';
      return;
    }
    status.textContent = '正在读取录入日期…';

    try {
      const { today, dates } = await window.api.reviewDates();
      if (request !== setupRequest) return;
      select.replaceChildren(...dates.map(({ date, count }) =>
        new Option(`${formatChineseDate(date)} · ${count} 个词`, date)
      ));
      if (!dates.length) {
        select.add(new Option('暂无录入日期', ''));
        status.textContent = '在「今日录入」保存单词后，就可以在这里复习。';
        return;
      }
      select.value = dates.find(({ date }) => date === previous)?.date
        ?? dates.find(({ date }) => date === today)?.date
        ?? dates[0].date;
      select.disabled = start.disabled = false;
      status.textContent = '每轮练习所选日期的全部有释义单词。';
    } catch {
      if (request !== setupRequest) return;
      status.textContent = '日期读取失败，请重新打开「默写复习」。';
    }
  }

  function normalize(value) {
    return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
  }

  function makeCard({ word, translation, definition }) {
    const literal = word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const answerPattern = new RegExp(`(?<![a-z0-9])${literal}(?![a-z0-9])`, 'giu');
    const clue = [translation, definition]
      .map(value => (value ?? '').trim().replace(answerPattern, '____'))
      .find(value => /\p{L}|\p{N}/u.test(value));
    return { word, clue };
  }

  function shuffle(cards) {
    for (let index = cards.length - 1; index > 0; index -= 1) {
      const other = Math.floor(Math.random() * (index + 1));
      [cards[index], cards[other]] = [cards[other], cards[index]];
    }
  }

  function uniqueCards(cards) {
    const unique = new Map();
    for (const card of cards) {
      const key = normalize(card.word);
      if (!unique.has(key)) unique.set(key, card);
    }
    return [...unique.values()];
  }

  async function start(event) {
    event.preventDefault();
    const startButton = $('#review-start');
    if (startButton.disabled || starting || session) return;
    const mode = $('#review-mode');
    const select = $('#review-date');
    const countInput = $('#review-count');
    const roundsInput = $('#review-rounds');
    const status = $('#review-setup-status');
    const random = mode.value === 'random';
    const date = random ? null : select.value;
    const count = countInput.valueAsNumber;
    const rounds = roundsInput.valueAsNumber;
    if (!roundsInput.reportValidity() || (random ? !countInput.reportValidity() : !date)) return;
    if (!Number.isSafeInteger(rounds)) {
      status.textContent = '请输入较小的复习轮数。';
      return;
    }
    if (random && !Number.isSafeInteger(count)) {
      status.textContent = '请输入较小的抽取数量。';
      return;
    }

    starting = true;
    mode.disabled = select.disabled = countInput.disabled = roundsInput.disabled = startButton.disabled = true;
    status.textContent = '正在读取释义…';
    try {
      const words = random ? await window.api.reviewPool() : await window.api.reviewWords(date);
      const usable = words.map(makeCard).filter(card => card.clue);
      const cards = random ? uniqueCards(usable) : usable;
      if (random && cards.length < count) {
        status.textContent = cards.length
          ? `目前有 ${cards.length} 个可用于随机默写的词，请将抽取数量改为 ${cards.length} 或更少。`
          : '暂无可用于随机默写的单词，请先录入有释义的单词。';
        return;
      }
      if (!cards.length) {
        status.textContent = words.length
          ? '这一天的单词还没有可用于默写的释义，可到单词详情中重新查询。'
          : '这一天已没有单词记录，请选择其他日期。';
        return;
      }
      if (!Number.isSafeInteger(rounds * (random ? count : cards.length))) {
        status.textContent = '请输入较小的复习轮数。';
        return;
      }
      const unavailable = random ? 0 : words.length - cards.length;
      $('#review-source-note').textContent = `本次跳过了 ${unavailable} 个暂无可用释义的词。`;
      $('#review-source-note').classList.toggle('hidden', unavailable === 0);
      shuffle(cards);
      if (random) cards.length = count;
      session = { date, rounds, cards, round: 1, index: 0, checked: false, correct: 0, incorrect: 0, skipped: 0 };
      show('quiz');
      renderQuestion();
    } catch {
      status.textContent = '释义读取失败，请再试一次。';
    } finally {
      starting = false;
      mode.disabled = roundsInput.disabled = startButton.disabled = false;
      select.disabled = random;
      countInput.disabled = !random;
    }
  }

  function renderQuestion() {
    session.checked = false;
    const source = session.date ? `${session.date} 录入` : '随机抽词';
    $('#review-progress').textContent = `${source} · 第 ${session.round} / ${session.rounds} 轮 · 第 ${session.index + 1} / ${session.cards.length} 题`;
    $('#review-clue').textContent = session.cards[session.index].clue;
    const input = $('#review-answer');
    input.value = '';
    input.readOnly = false;
    $('#review-feedback').classList.add('hidden');
    $('#review-skip').classList.remove('hidden');
    $('#review-submit').textContent = '检查答案';
    focus('#review-answer');
  }

  function checkAnswer(skip = false) {
    if (!session || session.checked) return;
    const input = $('#review-answer');
    const answer = normalize(input.value);
    const word = session.cards[session.index].word;
    const feedback = $('#review-feedback');
    if (!skip && !answer) {
      feedback.textContent = '请输入拼写，或选择「我不会」。';
      feedback.className = 'review-incorrect';
      focus('#review-answer');
      return;
    }
    const result = skip ? 'skipped' : answer === normalize(word) ? 'correct' : 'incorrect';
    const label = { correct: '答对了', incorrect: '拼写有误', skipped: '已跳过' }[result];
    session[result] += 1;
    session.checked = true;
    input.readOnly = true;
    feedback.textContent = `${label}。正确拼写：${word}`;
    feedback.className = `review-${result}`;
    $('#review-skip').classList.add('hidden');
    const endOfRound = session.index + 1 === session.cards.length;
    $('#review-submit').textContent = endOfRound
      ? (session.round === session.rounds ? '查看结果' : '开始下一轮')
      : '下一题';
    focus('#review-submit');
  }

  function nextQuestion(event) {
    event.preventDefault();
    if (!session) return;
    if (!session.checked) {
      checkAnswer();
      return;
    }

    session.index += 1;
    if (session.index === session.cards.length) {
      if (session.round === session.rounds) {
        const source = session.date ? `${formatChineseDate(session.date)}录入的` : '随机抽取的';
        $('#review-summary-detail').textContent = `已完成${source} ${session.cards.length} 个词，共 ${session.rounds} 轮。`;
        for (const result of ['correct', 'incorrect', 'skipped']) $(`#review-${result}`).textContent = session[result];
        show('summary');
        focus('#review-summary-title');
        return;
      }
      session.round += 1;
      session.index = 0;
      shuffle(session.cards);
    }
    renderQuestion();
  }

  async function reset() {
    session = null;
    await open();
    if (!$('#review-count').disabled) focus('#review-count');
    else focus($('#review-date').disabled ? '[data-view="review"]' : '#review-date');
  }

  function bind() {
    $('#review-mode').addEventListener('change', open);
    $('#review-setup').addEventListener('submit', start);
    $('#review-quiz').addEventListener('submit', nextQuestion);
    $('#review-skip').addEventListener('click', () => checkAnswer(true));
    $('#review-exit').addEventListener('click', reset);
    $('#review-again').addEventListener('click', reset);
  }

  return { open, bind };
})();
