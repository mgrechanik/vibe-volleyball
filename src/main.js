// Браузерная обвязка: рендер на canvas, ввод, игровой цикл.
// Игровой механики здесь нет — вся логика в src/game.js.
import {
  PARAMS, createGame, step, DEFAULT_SETTINGS, SETTINGS_LIMITS,
  normalizeSettings, maxNetHeight,
  DEFAULT_LANGUAGE, normalizeLanguage, translate, resultText,
} from './game.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// Размеры холста до первой партии — из блока констант игровой логики.
canvas.width = PARAMS.COURT_W;
canvas.height = PARAMS.COURT_H;

const game = createGame();

// ==== Окно «Новая игра» ====
const modal = document.getElementById('new-game');
const resultEl = document.getElementById('result');
const startButton = document.getElementById('start');
const newGameButton = document.getElementById('new-game-button');

// ==== Настройки игры ====
const halfWidthInput = document.getElementById('setting-half-width');
const courtHeightInput = document.getElementById('setting-court-height');
const netHeightInput = document.getElementById('setting-net-height');
const resetButton = document.getElementById('reset-settings');

// Срок жизни cookie — год.
const COOKIE_MAX_AGE = 31536000; // с

// ==== Язык интерфейса ====
const languageSelect = document.getElementById('language');
const LANGUAGE_COOKIE = 'volleyball-lang';

/** Текущий язык интерфейса. */
let language = DEFAULT_LANGUAGE;

/** Читает язык из cookie; неизвестное значение или отсутствие — по умолчанию. */
function readLanguageCookie() {
  const prefix = `${LANGUAGE_COOKIE}=`;
  const entry = document.cookie.split('; ').find((c) => c.startsWith(prefix));
  if (!entry) return DEFAULT_LANGUAGE;
  try {
    return normalizeLanguage(decodeURIComponent(entry.slice(prefix.length)));
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

/** Записывает язык в cookie на год. */
function writeLanguageCookie(lang) {
  const value = encodeURIComponent(lang);
  document.cookie = `${LANGUAGE_COOKIE}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

/**
 * Переводит все помеченные тексты страницы и окна на выбранный язык.
 * Значения полей, радиокнопки и состояние блока настроек не трогаются.
 */
function applyLanguage(lang) {
  language = normalizeLanguage(lang);
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = translate(language, element.dataset.i18n);
  }
  document.title = translate(language, 'title');
  document.documentElement.lang = language;
  languageSelect.value = language;
}

/** Перерисовывает итог завершённой партии на текущем языке. */
function renderResult() {
  if (game.phase !== 'over') return;
  resultEl.textContent = resultText(language, game.winner, game.score);
}

// Язык из cookie — на страницу до первого кадра отрисовки.
applyLanguage(readLanguageCookie());

languageSelect.addEventListener('change', () => {
  writeLanguageCookie(normalizeLanguage(languageSelect.value));
  applyLanguage(languageSelect.value);
  renderResult();
});

// Пределы полей — из блока констант игровой логики.
halfWidthInput.min = SETTINGS_LIMITS.halfWidth.min;
halfWidthInput.max = SETTINGS_LIMITS.halfWidth.max;
courtHeightInput.min = SETTINGS_LIMITS.courtHeight.min;
courtHeightInput.max = SETTINGS_LIMITS.courtHeight.max;
netHeightInput.min = SETTINGS_LIMITS.netHeight.min;

// ==== Настройки в cookie ====
const SETTINGS_COOKIE = 'volleyball-settings';

/** Читает настройки из cookie; ошибка разбора или отсутствие — по умолчанию. */
function readSettingsCookie() {
  const prefix = `${SETTINGS_COOKIE}=`;
  const entry = document.cookie.split('; ').find((c) => c.startsWith(prefix));
  if (!entry) return DEFAULT_SETTINGS;
  try {
    const raw = JSON.parse(decodeURIComponent(entry.slice(prefix.length)));
    return normalizeSettings(raw);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Записывает настройки в cookie на год. */
function writeSettingsCookie(settings) {
  const value = encodeURIComponent(JSON.stringify(settings));
  document.cookie = `${SETTINGS_COOKIE}=${value}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

/** Обновляет предел поля сетки по текущей высоте площадки. */
function updateNetLimit() {
  const height = normalizeSettings({ courtHeight: courtHeightInput.value }).courtHeight;
  netHeightInput.max = maxNetHeight(height);
}

/** Записывает настройки в поля формы. */
function fillSettingsFields(settings) {
  halfWidthInput.value = settings.halfWidth;
  courtHeightInput.value = settings.courtHeight;
  netHeightInput.value = settings.netHeight;
  updateNetLimit();
}

/**
 * Читает настройки из полей и приводит их к допустимым значениям.
 * Поле скорости скрыто, поэтому normalizeSettings подставляет скорость 1x.
 */
function readSettingsFields() {
  return normalizeSettings({
    halfWidth: halfWidthInput.value,
    courtHeight: courtHeightInput.value,
    netHeight: netHeightInput.value,
  });
}

courtHeightInput.addEventListener('input', updateNetLimit);

resetButton.addEventListener('click', () => {
  fillSettingsFields(DEFAULT_SETTINGS);
  writeSettingsCookie(DEFAULT_SETTINGS);
});

// Настройки из cookie — в поля до первой партии.
fillSettingsFields(readSettingsCookie());

// Партия идёт только при закрытом окне.
let running = false;

/** Начинает новую партию с выбранными стороной, противником и настройками. */
function startGame() {
  const side = document.querySelector('input[name="side"]:checked').value;
  const opponent = document.querySelector('input[name="opponent"]:checked').value;
  const settings = readSettingsFields();
  // В полях остаются те значения, с которыми идёт партия.
  fillSettingsFields(settings);
  writeSettingsCookie(settings);

  const fresh = createGame(Date.now() % 2147483647, {}, {
    mode: opponent === 'human' ? 'vs-human' : 'vs-ai',
    humanSide: side,
    settings,
  });
  Object.assign(game, fresh);
  // Холст принимает размер новой партии.
  canvas.width = game.params.COURT_W;
  canvas.height = game.params.COURT_H;
  running = true;
  keys.clear();
  modal.hidden = true;
  newGameButton.hidden = false;
  resultEl.hidden = true;
  resultEl.textContent = '';
  // Снимаем фокус с кнопки, чтобы Пробел во время партии её не нажимал.
  startButton.blur();
}

/** Показывает итог завершённой партии и открывает окно «Новая игра». */
function showResult() {
  running = false;
  renderResult();
  resultEl.hidden = false;
  modal.hidden = false;
  newGameButton.hidden = true;
  startButton.focus();
}

/**
 * Открывает окно «Новая игра» во время партии: текущая партия замирает
 * и остаётся на экране, пока игрок не начнёт новую.
 */
function openNewGame() {
  running = false;
  keys.clear();
  resultEl.hidden = true;
  resultEl.textContent = '';
  modal.hidden = false;
  newGameButton.hidden = true;
  startButton.focus();
}

startButton.addEventListener('click', startGame);
newGameButton.addEventListener('click', openNewGame);

// ==== Ввод ====
// Работаем с event.code, а не с event.key: код клавиши не зависит от
// раскладки (русская/английская) и регистра.
const keys = new Set();
// Клавиши правого игрока: стрелки и Пробел; левого: A, D, W.
const CONTROL_CODES = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space',
  'KeyA', 'KeyD', 'KeyW',
]);

addEventListener('keydown', (event) => {
  // Прокрутку страницы гасим только во время партии, чтобы в окне
  // «Новая игра» Пробел и стрелки работали как обычно.
  if (running && CONTROL_CODES.has(event.code)) event.preventDefault();
  if (event.repeat || !running) return;
  keys.add(event.code);
});
addEventListener('keyup', (event) => keys.delete(event.code));

/** Снимок состояния клавиш левого игрока (A, D, W). */
function readInputLeft() {
  return {
    left: keys.has('KeyA'),
    right: keys.has('KeyD'),
    jump: keys.has('KeyW'),
  };
}

/** Снимок состояния клавиш правого игрока (стрелки, Пробел). */
function readInputRight() {
  return {
    left: keys.has('ArrowLeft'),
    right: keys.has('ArrowRight'),
    jump: keys.has('ArrowUp') || keys.has('Space'),
  };
}

// ==== Игровой цикл ====
let last = performance.now();

function frame(now) {
  // dt в секундах; ограничиваем сверху, чтобы при потере фокуса
  // окна мяч не «телепортировался» на большой шаг.
  const dt = Math.min((now - last) / 1000, 1 / 30);
  last = now;

  if (running) {
    step(game, dt, readInputLeft(), readInputRight());
    if (game.phase === 'over') showResult();
  }
  draw();

  requestAnimationFrame(frame);
}

// ==== Рендер (без анимаций — только текущие координаты состояния) ====
function draw() {
  const { COURT_W, COURT_H, NET_W, NET_H, BODY_H, HEAD_R, BALL_R } = game.params;

  // Фон.
  ctx.fillStyle = '#11111b';
  ctx.fillRect(0, 0, COURT_W, COURT_H);

  // Пол.
  ctx.fillStyle = '#45475a';
  ctx.fillRect(0, COURT_H - 2, COURT_W, 2);

  // Сетка посередине.
  const netLeft = (COURT_W - NET_W) / 2;
  ctx.fillStyle = '#cdd6f4';
  ctx.fillRect(netLeft, COURT_H - NET_H, NET_W, NET_H);

  // Игроки: палка-тело + круг-голова.
  drawPlayer(game.players.left, '#a6e3a1', BODY_H, HEAD_R);
  drawPlayer(game.players.right, '#f38ba8', BODY_H, HEAD_R);

  // Мяч.
  ctx.fillStyle = '#f9e2af';
  ctx.beginPath();
  ctx.arc(game.ball.x, game.ball.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();

  // Счёт.
  ctx.fillStyle = '#cdd6f4';
  ctx.font = '24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${game.score.left} : ${game.score.right}`, COURT_W / 2, 36);
}

/** Рисует игрока: вертикальная палка-тело и круг-голова на её конце. */
function drawPlayer(player, color, BODY_H, HEAD_R) {
  const headY = player.y - BODY_H - HEAD_R;

  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(player.x, player.y);
  ctx.lineTo(player.x, player.y - BODY_H);
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(player.x, headY, HEAD_R, 0, Math.PI * 2);
  ctx.fill();
}

requestAnimationFrame(frame);
