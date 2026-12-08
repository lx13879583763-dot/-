const review = (() => {
  let session = null;
  let loadingDates = 0;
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
    const request = ++loadingDates;
    const select = $('#review-date');
    const start = $('#review-start');
    const status = $('#review-setup-status');
    const previous = select.value;
    select.disabled = start.disabled = true;
    status.textContent = '正在读取录入日期…';

    try {
      const { today, dates } = await window.api.reviewDates();
      if (request !== loadingDates) return;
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
      if (request !== loadingDates) return;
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

  async function start(event) {
    event.preventDefault();
    if (starting || session) return;
    const select = $('#review-date');
    const roundsInput = $('#review-rounds');
    const startButton = $('#review-start');
    const status = $('#review-setup-status');
    const date = select.value;
    const rounds = roundsInput.valueAsNumber;
    if (!date || !roundsInput.reportValidity()) return;
    if (!Number.isSafeInteger(rounds)) {
      status.textContent = '请输入较小的复习轮数。';
      return;
    }

    starting = true;
    select.disabled = roundsInput.disabled = startButton.disabled = true;
    status.textContent = '正在读取释义…';
    try {
      const words = await window.api.reviewWords(date);
      const cards = words.map(makeCard).filter(card => card.clue);
      if (!cards.length) {
        status.textContent = words.length
          ? '这一天的单词还没有可用于默写的释义，可到单词详情中重新查询。'
          : '这一天已没有单词记录，请选择其他日期。';
        return;
      }
      if (!Number.isSafeInteger(rounds * cards.length)) {
        status.textContent = '请输入较小的复习轮数。';
        return;
      }
      const unavailable = words.length - cards.length;
      $('#review-source-note').textContent = `本次跳过了 ${unavailable} 个暂无可用释义的词。`;
      $('#review-source-note').classList.toggle('hidden', unavailable === 0);
      session = { date, rounds, cards, round: 1, index: 0, checked: false, correct: 0, incorrect: 0, skipped: 0 };
      shuffle(cards);
      show('quiz');
      renderQuestion();
    } catch {
      status.textContent = '释义读取失败，请再试一次。';
    } finally {
      starting = false;
      select.disabled = roundsInput.disabled = startButton.disabled = false;
    }
  }

  function renderQuestion() {
    session.checked = false;
    $('#review-progress').textContent = `${session.date} 录入 · 第 ${session.round} / ${session.rounds} 轮 · 第 ${session.index + 1} / ${session.cards.length} 题`;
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
        $('#review-summary-detail').textContent = `已完成 ${formatChineseDate(session.date)}录入的 ${session.cards.length} 个词，共 ${session.rounds} 轮。`;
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
    focus($('#review-date').disabled ? '[data-view="review"]' : '#review-date');
  }

  function bind() {
    $('#review-setup').addEventListener('submit', start);
    $('#review-quiz').addEventListener('submit', nextQuestion);
    $('#review-skip').addEventListener('click', () => checkAnswer(true));
    $('#review-exit').addEventListener('click', reset);
    $('#review-again').addEventListener('click', reset);
  }

  return { open, bind };
})();
