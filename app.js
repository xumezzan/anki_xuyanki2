// ============================================================
// WORDLY — Main Application
// ============================================================

// ---- Telegram WebApp init ----
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
  tg.setHeaderColor('#0a0a14');
  tg.setBackgroundColor('#0a0a14');
}

// ---- Constants ----
const DAILY_GOAL     = 10;
const SESSION_SIZE   = () => parseInt(document.getElementById('setting-session-size')?.value || '10');
const LEVELS = [
  { name: 'Beginner',     xp: 0   },
  { name: 'Elementary',   xp: 100 },
  { name: 'Pre-Intermediate', xp: 250 },
  { name: 'Intermediate', xp: 500 },
  { name: 'Upper-Intermediate', xp: 900 },
  { name: 'Advanced',     xp: 1500 },
  { name: 'Expert',       xp: 2500 },
];

// ---- State ----
let state = loadState();
let currentSession = null;
let currentGame    = null;

// ---- DOM helpers ----
const $  = id => document.getElementById(id);
const $$ = s  => document.querySelectorAll(s);

// ============================================================
// PERSISTENCE
// ============================================================

function loadState() {
  try {
    const raw = localStorage.getItem('wordly_state');
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return {
    userId:    'user',
    userName:  'Learner',
    xp:        0,
    sessions:  0,
    streak:    0,
    lastDate:  null,
    todayCount:0,
    words: {},   // { wordId: { score: 0-5, seen: n, lastSeen: ts } }
    achievements: [],
    settings: { autoAudio: false, spaced: true, sessionSize: 10 },
  };
}

function saveState() {
  localStorage.setItem('wordly_state', JSON.stringify(state));
}

function getWordState(wordId) {
  return state.words[wordId] || { score: 0, seen: 0, lastSeen: 0 };
}

function setWordScore(wordId, delta) {
  const ws = getWordState(wordId);
  ws.score   = Math.max(0, Math.min(5, ws.score + delta));
  ws.seen    += 1;
  ws.lastSeen = Date.now();
  state.words[wordId] = ws;
}

// ============================================================
// STREAK & DATE LOGIC
// ============================================================

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function checkStreak() {
  const today = todayStr();
  if (state.lastDate === today) return;
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  if (state.lastDate === yesterday) {
    state.streak += 1;
  } else if (state.lastDate !== today) {
    state.streak  = state.lastDate ? 0 : state.streak;
    state.todayCount = 0;
  }
  state.lastDate = today;
  if (state.todayCount === undefined) state.todayCount = 0;
}

// ============================================================
// XP & LEVELS
// ============================================================

function addXP(amount) {
  state.xp += amount;
  checkAchievements();
  saveState();
}

function getLevel() {
  let lv = 1;
  for (let i = LEVELS.length - 1; i >= 0; i--) {
    if (state.xp >= LEVELS[i].xp) { lv = i + 1; break; }
  }
  return lv;
}

function getLevelName() {
  return LEVELS[getLevel() - 1]?.name || 'Expert';
}

function getXPForNext() {
  const lv = getLevel();
  return LEVELS[lv]?.xp || LEVELS[LEVELS.length - 1].xp;
}

function getXPProgress() {
  const cur  = LEVELS[getLevel() - 1].xp;
  const next = getXPForNext();
  return Math.min(100, Math.round(((state.xp - cur) / (next - cur)) * 100));
}

// ============================================================
// ACHIEVEMENTS
// ============================================================

const ACHIEVEMENT_DEFS = [
  { id:'first_word',   icon:'🌱', name:'Первое слово',    desc:'Изучить первое слово',      condition: s => Object.keys(s.words).length >= 1 },
  { id:'ten_words',    icon:'📗', name:'10 слов',         desc:'Изучить 10 слов',           condition: s => Object.keys(s.words).length >= 10 },
  { id:'fifty_words',  icon:'📘', name:'50 слов',         desc:'Изучить 50 слов',           condition: s => Object.keys(s.words).length >= 50 },
  { id:'hundred_words',icon:'📙', name:'100 слов',        desc:'Изучить 100 слов',          condition: s => Object.keys(s.words).length >= 100 },
  { id:'streak_3',     icon:'🔥', name:'3 дня подряд',    desc:'Streak 3 дня',              condition: s => s.streak >= 3 },
  { id:'streak_7',     icon:'🚀', name:'Неделя!',         desc:'Streak 7 дней',             condition: s => s.streak >= 7 },
  { id:'streak_30',    icon:'🏆', name:'Месяц!',          desc:'Streak 30 дней',            condition: s => s.streak >= 30 },
  { id:'sessions_10',  icon:'⚡', name:'Марафон',         desc:'Завершить 10 сессий',       condition: s => s.sessions >= 10 },
  { id:'xp_500',       icon:'💎', name:'500 XP',          desc:'Набрать 500 XP',            condition: s => s.xp >= 500 },
];

function checkAchievements() {
  ACHIEVEMENT_DEFS.forEach(a => {
    if (!state.achievements.includes(a.id) && a.condition(state)) {
      state.achievements.push(a.id);
      showToast(`${a.icon} Достижение: ${a.name}!`);
    }
  });
}

// ============================================================
// SPACED REPETITION — word selection
// ============================================================

function selectSessionWords(catId, n) {
  const pool = getWordsByCategory(catId);
  const useSpaced = $('setting-spaced')?.checked ?? state.settings?.spaced ?? true;

  if (!useSpaced) {
    return shuffle(pool).slice(0, n);
  }

  // Score = lower score = higher priority + time factor
  const scored = pool.map(w => {
    const ws    = getWordState(w.id);
    const decay = ws.lastSeen ? (Date.now() - ws.lastSeen) / 3600000 : 999;
    const prio  = (5 - ws.score) * 10 + Math.min(decay, 24);
    return { w, prio };
  });

  scored.sort((a, b) => b.prio - a.prio);
  // Take top half deterministically + some random from rest
  const topN = Math.ceil(n * 0.6);
  const top  = scored.slice(0, topN).map(x => x.w);
  const rest = shuffle(scored.slice(topN).map(x => x.w));
  return shuffle([...top, ...rest]).slice(0, n);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ============================================================
// NAVIGATION
// ============================================================

function showScreen(id, noNav = false) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  const screen = $(`screen-${id}`);
  if (screen) screen.classList.add('active');

  const navMap = { home: 'home', learn: 'learn-all', game: 'games', profile: 'profile', result: null };
  if (!noNav) {
    $$('.nav-btn').forEach(b => b.classList.remove('active'));
    const navTarget = navMap[id];
    if (navTarget) {
      const btn = document.querySelector(`.nav-btn[data-screen="${navTarget}"]`);
      if (btn) btn.classList.add('active');
    }
  }

  const hideNav = ['learn', 'game', 'result'].includes(id);
  $('bottom-nav').style.display = hideNav ? 'none' : 'flex';
}

// ---- Bottom nav ----
$$('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const sc = btn.dataset.screen;
    if (sc === 'learn-all') {
      startLearning('all');
    } else if (sc === 'games') {
      showScreen('home');
      setTimeout(() => {
        const el = $('games-row');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
      $$('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    } else {
      showScreen(sc);
      if (sc === 'profile') renderProfile();
      if (sc === 'home')    renderHome();
    }
  });
});

// ============================================================
// HOME SCREEN RENDER
// ============================================================

function renderHome() {
  checkStreak();

  // Greeting
  const userName = tg?.initDataUnsafe?.user?.first_name || state.userName;
  $('user-name').textContent     = userName;
  $('streak-count').textContent  = state.streak;

  // Stats
  const knownCount = Object.values(state.words).filter(w => w.score >= 3).length;
  $('stat-learned').textContent  = knownCount;
  $('stat-total').textContent    = ALL_WORDS.length;
  $('stat-today').textContent    = state.todayCount || 0;

  // Progress
  const pct = Math.min(100, Math.round(((state.todayCount || 0) / DAILY_GOAL) * 100));
  $('today-progress').style.width = `${pct}%`;
  $('progress-label').textContent = `${state.todayCount || 0} / ${DAILY_GOAL} слов сегодня`;

  // Categories
  const grid = $('categories-grid');
  grid.innerHTML = '';
  CATEGORIES.forEach(cat => {
    const words   = getWordsByCategory(cat.id);
    const learned = words.filter(w => (state.words[w.id]?.score || 0) >= 3).length;
    const card    = document.createElement('div');
    card.className = 'category-card';
    card.innerHTML = `
      <div class="cat-glow" style="background:${cat.gradient}"></div>
      <div class="cat-emoji">${cat.emoji}</div>
      <div>
        <div class="cat-name">${cat.name}</div>
        <div class="cat-count">${learned}/${words.length} слов</div>
      </div>
    `;
    card.addEventListener('click', () => startLearning(cat.id, cat.name));
    grid.appendChild(card);
  });

  // Games row
  const gamesRow = $('games-row');
  gamesRow.innerHTML = '';
  const games = [
    { id: 'choice',   icon: '🎯', name: 'Угадай перевод',   desc: 'Выбери правильный вариант' },
    { id: 'builder',  icon: '🔤', name: 'Собери слово',      desc: 'Сложи слово из букв' },
    { id: 'matching', icon: '🃏', name: 'Найди пару',        desc: 'Соедини слова с переводом' },
    { id: 'speed',    icon: '⚡',  name: 'На скорость',      desc: '60 секунд, максимум слов' },
  ];
  games.forEach(g => {
    const card = document.createElement('div');
    card.className = 'game-card';
    card.innerHTML = `
      <div class="game-icon">${g.icon}</div>
      <div class="game-name">${g.name}</div>
      <div class="game-desc">${g.desc}</div>
    `;
    card.addEventListener('click', () => startGame(g.id));
    gamesRow.appendChild(card);
  });
}

// ============================================================
// LEARN SESSION
// ============================================================

function startLearning(catId = 'all', catName = 'Все слова') {
  const n       = SESSION_SIZE();
  const words   = selectSessionWords(catId, n);
  if (!words.length) { showToast('Слова не найдены'); return; }

  currentSession = {
    catId, catName, words,
    index: 0,
    known: 0,
    dont:  0,
    flipped: false,
  };

  $('learn-category-name').textContent = catName;
  showScreen('learn');
  renderCard();
  setupSwipe();
}

function renderCard() {
  const s    = currentSession;
  const word = s.words[s.index];
  if (!word) { endSession(); return; }

  // Reset flip
  s.flipped = false;
  const card = $('flashcard');
  card.classList.remove('flipped', 'swipe-right', 'swipe-left');

  // Remove old indicators
  card.querySelectorAll('.swipe-indicator').forEach(el => el.remove());

  // Populate
  $('card-word').textContent          = word.word;
  $('card-transcription').textContent = word.trans;
  $('card-translation').textContent   = word.ru;
  $('card-example').textContent       = word.ex || '';
  $('card-badge').textContent         = word.part;

  // Progress
  const pct = Math.round((s.index / s.words.length) * 100);
  $('card-progress-fill').style.width  = `${pct}%`;
  $('learn-progress-text').textContent = `${s.index + 1} / ${s.words.length}`;

  // Auto audio
  if ($('setting-auto-audio')?.checked) speakWord(word.word);
}

function flipCard() {
  currentSession.flipped = !currentSession.flipped;
  $('flashcard').classList.toggle('flipped', currentSession.flipped);
}

function markWord(know) {
  const s    = currentSession;
  const word = s.words[s.index];
  if (!word) return;

  if (know) { s.known++; setWordScore(word.id, 1); addXP(5); }
  else       { s.dont++;  setWordScore(word.id, -1); }

  state.todayCount = (state.todayCount || 0) + 1;
  saveState();

  // Animate card out
  const card = $('flashcard');
  card.classList.add(know ? 'swipe-right' : 'swipe-left');
  setTimeout(() => {
    s.index++;
    renderCard();
  }, 380);
}

function endSession() {
  state.sessions += 1;
  const xpEarned = currentSession.known * 5;
  addXP(xpEarned);
  checkStreak();
  state.lastDate = todayStr();
  saveState();
  checkAchievements();

  // Result screen
  $('r-known').textContent = currentSession.known;
  $('r-dont').textContent  = currentSession.dont;
  $('r-xp').textContent    = `+${xpEarned}`;

  const pct = currentSession.known / currentSession.words.length;
  if (pct >= 0.8)      { $('result-emoji').textContent = '🔥'; $('result-title').textContent = 'Отлично!'; $('result-sub').textContent = 'Ты в ударе сегодня!'; }
  else if (pct >= 0.5) { $('result-emoji').textContent = '💪'; $('result-title').textContent = 'Хороший результат'; $('result-sub').textContent = 'Продолжай в том же духе'; }
  else                 { $('result-emoji').textContent = '📖'; $('result-title').textContent = 'Нужно практиковаться'; $('result-sub').textContent = 'Повтори слова ещё раз'; }

  showScreen('result', true);
  if (pct >= 0.8) launchConfetti();

  $('bottom-nav').style.display = 'none';
}

// ============================================================
// SWIPE SUPPORT
// ============================================================

function setupSwipe() {
  const card = $('flashcard');
  let startX = 0, startY = 0, isDragging = false;
  let currentX = 0;

  function onStart(e) {
    if (!currentSession) return;
    const pt  = e.touches ? e.touches[0] : e;
    startX = pt.clientX;
    startY = pt.clientY;
    isDragging = true;
    card.style.transition = 'none';
  }

  function onMove(e) {
    if (!isDragging) return;
    const pt   = e.touches ? e.touches[0] : e;
    const dx   = pt.clientX - startX;
    const dy   = pt.clientY - startY;
    if (Math.abs(dy) > Math.abs(dx) * 1.5) { isDragging = false; return; }
    e.preventDefault();
    currentX   = dx;
    const rot  = dx * 0.08;
    card.style.transform = `translateX(${dx}px) rotate(${rot}deg)`;

    // Show indicators
    let knowInd = card.querySelector('.swipe-indicator.know');
    let dontInd = card.querySelector('.swipe-indicator.dont');
    if (!knowInd) {
      knowInd = document.createElement('div');
      knowInd.className = 'swipe-indicator know';
      knowInd.textContent = 'ЗНАЮ';
      card.appendChild(knowInd);
    }
    if (!dontInd) {
      dontInd = document.createElement('div');
      dontInd.className = 'swipe-indicator dont';
      dontInd.textContent = 'НЕТ';
      card.appendChild(dontInd);
    }
    knowInd.style.opacity = dx > 0 ? Math.min(1, dx / 60) : 0;
    dontInd.style.opacity = dx < 0 ? Math.min(1, -dx / 60) : 0;
  }

  function onEnd() {
    if (!isDragging) return;
    isDragging = false;
    card.style.transition = '';
    card.style.transform  = '';

    if (currentX >  80) markWord(true);
    else if (currentX < -80) markWord(false);
    else card.querySelectorAll('.swipe-indicator').forEach(el => el.style.opacity = 0);

    currentX = 0;
  }

  card.addEventListener('touchstart', onStart, { passive: true });
  card.addEventListener('touchmove',  onMove,  { passive: false });
  card.addEventListener('touchend',   onEnd);
  card.addEventListener('mousedown',  onStart);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup',   onEnd);
}

// ============================================================
// TTS (Text To Speech)
// ============================================================

function speakWord(word) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utt  = new SpeechSynthesisUtterance(word);
  utt.lang   = 'en-US';
  utt.rate   = 0.85;
  utt.pitch  = 1;
  window.speechSynthesis.speak(utt);
}

// ============================================================
// GAMES
// ============================================================

function startGame(gameId) {
  currentGame = { id: gameId, score: 0, errors: 0 };
  $('game-title').textContent = { choice:'Угадай перевод', builder:'Собери слово', matching:'Найди пару', speed:'На скорость' }[gameId] || 'Игра';
  showScreen('game', true);
  $('bottom-nav').style.display = 'none';

  switch (gameId) {
    case 'choice':   renderChoiceGame();  break;
    case 'builder':  renderBuilderGame(); break;
    case 'matching': renderMatchingGame();break;
    case 'speed':    renderSpeedGame();   break;
  }
}

// ---- Multiple Choice ----
function renderChoiceGame() {
  const pool  = shuffle(ALL_WORDS).slice(0, 15);
  let idx     = 0;
  let score   = 0;
  let errors  = 0;

  function next() {
    if (idx >= pool.length) {
      showGameResult(score, errors, 'choice');
      return;
    }
    const word    = pool[idx];
    const wrongs  = shuffle(ALL_WORDS.filter(w => w.id !== word.id)).slice(0, 3);
    const options = shuffle([word, ...wrongs]);

    $('game-container').innerHTML = `
      <div class="game-score">
        <span>Счёт: <span class="game-score-val">${score}</span></span>
        <span style="color:var(--text-2);font-size:13px">${idx + 1} / ${pool.length}</span>
      </div>
      <div class="card-progress-track"><div class="card-progress-fill" style="width:${(idx/pool.length)*100}%"></div></div>
      <div class="game-question">
        <div class="game-q-label">Переведи слово</div>
        <div class="game-q-word">${word.word}</div>
        <div style="font-size:13px;color:var(--text-3);margin-top:4px;font-style:italic">${word.trans}</div>
      </div>
      <div class="game-choice-grid">
        ${options.map(o => `<button class="choice-btn" data-id="${o.id}" data-correct="${o.id === word.id}">${o.ru}</button>`).join('')}
      </div>
    `;

    $$('.choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const correct = btn.dataset.correct === 'true';
        if (correct) {
          btn.classList.add('correct');
          score++;
          setWordScore(word.id, 1);
          addXP(3);
        } else {
          btn.classList.add('wrong');
          errors++;
          setWordScore(word.id, -1);
          document.querySelector('.choice-btn[data-correct="true"]').classList.add('correct');
        }
        $$('.choice-btn').forEach(b => b.style.pointerEvents = 'none');
        saveState();
        setTimeout(() => { idx++; next(); }, 900);
      });
    });
  }
  next();
}

// ---- Word Builder ----
function renderBuilderGame() {
  const pool = shuffle(ALL_WORDS).slice(0, 10);
  let idx    = 0;
  let score  = 0;
  let errors = 0;

  function next() {
    if (idx >= pool.length) { showGameResult(score, errors, 'builder'); return; }
    const word    = pool[idx];
    const letters = shuffle(word.word.split(''));
    let   picked  = [];

    function render() {
      $('game-container').innerHTML = `
        <div class="game-score">
          <span>Счёт: <span class="game-score-val">${score}</span></span>
          <span style="color:var(--text-2);font-size:13px">${idx + 1} / ${pool.length}</span>
        </div>
        <div class="game-question">
          <div class="game-q-label">Собери слово</div>
          <div style="font-size:18px;color:var(--text-2);margin-top:6px">${word.ru}</div>
        </div>
        <div class="word-builder-target" id="wb-target">
          ${Array.from({length: word.word.length}, (_, i) =>
            `<div class="letter-slot ${picked[i] ? 'filled' : ''}" data-pos="${i}">${picked[i] || ''}</div>`
          ).join('')}
        </div>
        <div class="word-builder-letters" id="wb-letters">
          ${letters.map((l, i) =>
            `<button class="letter-btn ${picked.includes(i) ? 'used' : ''}" data-li="${i}">${l}</button>`
          ).join('')}
        </div>
        <button class="btn-secondary" id="wb-clear" style="margin-top:16px;width:100%">Сбросить</button>
      `;

      $$('.letter-btn:not(.used)').forEach(btn => {
        btn.addEventListener('click', () => {
          const li = parseInt(btn.dataset.li);
          if (picked.includes(li)) return;
          picked.push(li);
          btn.classList.add('used');

          const assembled = picked.map(i => letters[i]).join('');
          $$('.letter-slot').forEach((slot, i) => {
            slot.textContent = picked[i] !== undefined ? letters[picked[i]] : '';
            slot.classList.toggle('filled', picked[i] !== undefined);
          });

          if (assembled === word.word) {
            score++;
            setWordScore(word.id, 1);
            addXP(5);
            saveState();
            showToast('✅ Верно!');
            setTimeout(() => { idx++; next(); }, 700);
          } else if (assembled.length === word.word.length) {
            errors++;
            setWordScore(word.id, -1);
            saveState();
            showToast('❌ Неверно, пробуй снова');
            picked = [];
            setTimeout(() => render(), 600);
          }
        });
      });

      $('wb-clear')?.addEventListener('click', () => { picked = []; render(); });
    }
    render();
  }
  next();
}

// ---- Matching ----
function renderMatchingGame() {
  const pool   = shuffle(ALL_WORDS).slice(0, 6);
  let sel      = null;
  let matched  = 0;
  let errors   = 0;
  const score  = { val: 0 };

  const words  = shuffle(pool.map(w => ({ id: w.id, text: w.word,  side: 'left'  })));
  const transl = shuffle(pool.map(w => ({ id: w.id, text: w.ru,    side: 'right' })));

  function render() {
    $('game-container').innerHTML = `
      <div class="game-score"><span>Счёт: <span class="game-score-val">${score.val}</span></span></div>
      <div style="font-size:13px;color:var(--text-2);text-align:center;margin-bottom:12px">Найди пары слов и переводов</div>
      <div class="matching-grid">
        ${[...words, ...transl].sort((a,b) => a.side === b.side ? 0 : (a.side === 'left' ? -1 : 1)).map(item =>
          `<div class="match-card" data-id="${item.id}" data-side="${item.side}">${item.text}</div>`
        ).join('')}
      </div>
    `;

    $$('.match-card:not(.matched)').forEach(card => {
      card.addEventListener('click', () => {
        if (card.classList.contains('matched')) return;
        if (!sel) {
          sel = card;
          card.classList.add('selected');
          return;
        }
        if (sel === card) { sel.classList.remove('selected'); sel = null; return; }
        if (sel.dataset.id === card.dataset.id && sel.dataset.side !== card.dataset.side) {
          // Match!
          sel.classList.remove('selected');
          sel.classList.add('matched');
          card.classList.add('matched');
          sel = null;
          matched++;
          score.val++;
          addXP(4);
          setWordScore(card.dataset.id, 1);
          saveState();
          if (matched === pool.length) {
            setTimeout(() => showGameResult(score.val, errors, 'matching'), 500);
          }
        } else {
          // Wrong
          errors++;
          card.classList.add('wrong');
          sel.classList.remove('selected');
          sel.classList.add('wrong');
          const prevSel = sel;
          setTimeout(() => { prevSel.classList.remove('wrong'); card.classList.remove('wrong'); }, 400);
          sel = null;
        }
      });
    });
  }
  render();
}

// ---- Speed Mode ----
function renderSpeedGame() {
  const pool   = shuffle(ALL_WORDS);
  let idx      = 0;
  let score    = 0;
  let errors   = 0;
  let timeLeft = 60;

  const timer = setInterval(() => {
    timeLeft--;
    const el = $('speed-timer');
    if (el) {
      el.textContent = timeLeft;
      el.classList.toggle('danger', timeLeft <= 10);
    }
    if (timeLeft <= 0) {
      clearInterval(timer);
      showGameResult(score, errors, 'speed');
    }
  }, 1000);

  function renderQ() {
    if (idx >= pool.length) idx = 0;
    const word   = pool[idx];
    const wrongs = shuffle(pool.filter(w => w.id !== word.id)).slice(0, 3);
    const opts   = shuffle([word, ...wrongs]);

    $('game-container').innerHTML = `
      <div class="game-score">
        <span>Счёт: <span class="game-score-val">${score}</span></span>
        <div class="game-timer" id="speed-timer">${timeLeft}</div>
      </div>
      <div class="game-question">
        <div class="game-q-word" style="margin-top:20px">${word.word}</div>
      </div>
      <div class="game-choice-grid" style="margin-top:16px">
        ${opts.map(o => `<button class="choice-btn" data-id="${o.id}" data-correct="${o.id === word.id}">${o.ru}</button>`).join('')}
      </div>
    `;

    $$('.choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const correct = btn.dataset.correct === 'true';
        if (correct) { score++; setWordScore(word.id, 1); addXP(2); }
        else         { errors++; setWordScore(word.id, -1); }
        saveState();
        idx++;
        renderQ();
      });
    });
  }
  renderQ();
}

function showGameResult(score, errors, gameId) {
  const xpEarned = score * 3;
  addXP(xpEarned);
  saveState();

  $('game-container').innerHTML = `
    <div class="game-result-mini">
      <div style="font-size:64px">${score >= errors ? '🏆' : '💪'}</div>
      <h2>${score >= errors ? 'Отлично!' : 'Неплохо!'}</h2>
      <p>Правильно: ${score} · Ошибки: ${errors} · +${xpEarned} XP</p>
      <button class="btn-primary" id="btn-game-home" style="width:100%;margin-top:8px">На главную</button>
      <button class="btn-secondary" id="btn-game-retry" style="width:100%;margin-top:12px">Ещё раз</button>
    </div>
  `;

  $('btn-game-home')?.addEventListener('click', () => { showScreen('home'); renderHome(); });
  $('btn-game-retry')?.addEventListener('click', () => startGame(gameId));
}

// ============================================================
// PROFILE SCREEN
// ============================================================

function renderProfile() {
  const userName = tg?.initDataUnsafe?.user?.first_name || state.userName;
  $('profile-username').textContent = userName;
  $('profile-avatar').textContent   = userName[0]?.toUpperCase() || 'W';
  $('profile-level').textContent    = `${getLevelName()} · Level ${getLevel()}`;

  $('xp-value').textContent  = `${state.xp} XP`;
  $('xp-bar').style.width    = `${getXPProgress()}%`;
  $('xp-next').textContent   = `До следующего уровня: ${getXPForNext() - state.xp} XP`;

  const known = Object.values(state.words).filter(w => w.score >= 3).length;
  $('p-total').textContent    = Object.keys(state.words).length;
  $('p-known').textContent    = known;
  $('p-streak').textContent   = state.streak;
  $('p-sessions').textContent = state.sessions;

  // Achievements
  const list = $('achievements-list');
  list.innerHTML = '';
  ACHIEVEMENT_DEFS.forEach(a => {
    const earned = state.achievements.includes(a.id);
    const item   = document.createElement('div');
    item.className = `achievement-item ${earned ? '' : 'locked'}`;
    item.innerHTML = `
      <div class="ach-icon">${a.icon}</div>
      <div class="ach-info">
        <div class="ach-name">${a.name}</div>
        <div class="ach-desc">${a.desc}</div>
      </div>
      <div class="ach-badge ${earned ? 'earned' : ''}">${earned ? '✓ Получено' : 'Заблокировано'}</div>
    `;
    list.appendChild(item);
  });

  // Settings sync
  const ss = $('setting-session-size');
  if (ss) ss.value = state.settings?.sessionSize || 10;
  const sa = $('setting-auto-audio');
  if (sa) sa.checked = state.settings?.autoAudio || false;
  const sp = $('setting-spaced');
  if (sp) sp.checked = state.settings?.spaced !== false;
}

// Settings save
['setting-session-size','setting-auto-audio','setting-spaced'].forEach(id => {
  const el = $(id);
  if (!el) return;
  el.addEventListener('change', () => {
    state.settings = state.settings || {};
    state.settings.sessionSize = parseInt($('setting-session-size')?.value || 10);
    state.settings.autoAudio   = $('setting-auto-audio')?.checked || false;
    state.settings.spaced      = $('setting-spaced')?.checked !== false;
    saveState();
  });
});

// ============================================================
// VOICE INPUT (Web Speech API)
// ============================================================

function setupVoiceInput() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return;

  // Inject modal
  const modal = document.createElement('div');
  modal.className = 'voice-modal';
  modal.id = 'voice-modal';
  modal.innerHTML = `
    <div class="voice-sheet">
      <div class="voice-pulse">🎤</div>
      <div class="voice-status">Говори слово по-английски</div>
      <div class="voice-transcript" id="voice-transcript">...</div>
      <button class="btn-secondary" id="btn-voice-close" style="margin-top:24px;width:100%">Закрыть</button>
    </div>
  `;
  document.body.appendChild(modal);

  $('btn-voice-close')?.addEventListener('click', () => modal.classList.remove('open'));

  const recognition  = new SpeechRecognition();
  recognition.lang   = 'en-US';
  recognition.interimResults = true;

  recognition.onresult = (e) => {
    const transcript = e.results[0][0].transcript.trim().toLowerCase().replace(/[^a-z ]/g, '');
    $('voice-transcript').textContent = transcript;
    if (e.results[0].isFinal) {
      const match = ALL_WORDS.find(w => w.word === transcript);
      if (match) {
        showToast(`📖 «${match.word}» добавлено в повторение`);
        setWordScore(match.id, -3);
        saveState();
      } else {
        showToast(`🔍 Слово «${transcript}» не найдено в базе`);
      }
      setTimeout(() => modal.classList.remove('open'), 1200);
    }
  };
  recognition.onerror = () => modal.classList.remove('open');

  // Expose via floating mic button on home
  document.addEventListener('click', (e) => {
    if (e.target.closest('#mic-fab')) {
      modal.classList.add('open');
      recognition.start();
    }
  });
}

// ============================================================
// CONFETTI
// ============================================================

function launchConfetti() {
  const canvas = $('confetti-canvas');
  if (!canvas) return;
  const ctx    = canvas.getContext('2d');
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ['#4f8ef7','#9b6dff','#e855d4','#4dd9c8','#ffd060','#4ddd8a'];
  const pieces = Array.from({ length: 120 }, () => ({
    x:   Math.random() * canvas.width,
    y:   -10,
    r:   Math.random() * 6 + 3,
    d:   Math.random() * 6 + 2,
    c:   colors[Math.floor(Math.random() * colors.length)],
    t:   Math.random() * Math.PI * 2,
    ts:  Math.random() * .04 + .02,
    ang: Math.random() * 360,
    aspd: Math.random() * 5 - 2.5,
  }));

  let frame = 0;
  function draw() {
    if (frame++ > 200) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach(p => {
      p.t   += p.ts;
      p.y   += p.d;
      p.x   += Math.sin(p.t) * 2;
      p.ang += p.aspd;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.ang * Math.PI / 180);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.r, -p.r/2, p.r*2, p.r);
      ctx.restore();
    });
    requestAnimationFrame(draw);
  }
  draw();
}

// ============================================================
// TOAST
// ============================================================

let toastTimer;
function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2500);
}

// ============================================================
// EVENT LISTENERS
// ============================================================

// Home buttons
$('btn-start-learn')?.addEventListener('click', () => startLearning('all'));

// Learn screen
$('flashcard')?.addEventListener('click', flipCard);
$('btn-flip')?.addEventListener('click', (e) => { e.stopPropagation(); flipCard(); });
$('btn-know')?.addEventListener('click', () => markWord(true));
$('btn-dont')?.addEventListener('click', () => markWord(false));
$('btn-audio')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const word = currentSession?.words[currentSession.index]?.word;
  if (word) speakWord(word);
});
$('btn-back-learn')?.addEventListener('click', () => { showScreen('home'); renderHome(); });

// Game screen
$('btn-back-game')?.addEventListener('click', () => { showScreen('home'); renderHome(); });

// Result screen
$('btn-result-home')?.addEventListener('click',  () => { showScreen('home'); renderHome(); });
$('btn-result-retry')?.addEventListener('click', () => {
  const s = currentSession;
  if (s) startLearning(s.catId, s.catName);
  else    showScreen('home');
});

// Keyboard support (desktop)
document.addEventListener('keydown', (e) => {
  if (!currentSession) return;
  if (e.key === 'ArrowRight' || e.key === 'k') markWord(true);
  if (e.key === 'ArrowLeft'  || e.key === 'n') markWord(false);
  if (e.key === ' ') { e.preventDefault(); flipCard(); }
});

// ============================================================
// INIT
// ============================================================

function init() {
  checkStreak();
  renderHome();
  setupVoiceInput();

  // Telegram user name
  if (tg?.initDataUnsafe?.user?.first_name) {
    state.userName = tg.initDataUnsafe.user.first_name;
    saveState();
  }

  showToast('👋 Добро пожаловать в Wordly!');
}

init();
