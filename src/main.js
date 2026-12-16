// Браузерная обвязка: рендер на canvas, ввод, игровой цикл.
// Игровой механики здесь нет — вся логика в src/game.js.
import { PARAMS, createGame, step } from './game.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// Размеры холста берём из блока констант игровой логики.
canvas.width = PARAMS.COURT_W;
canvas.height = PARAMS.COURT_H;

const game = createGame();

// ==== Ввод ====
const keys = new Set();
const CONTROL_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', ' '];

addEventListener('keydown', (event) => {
  if (CONTROL_KEYS.includes(event.key)) event.preventDefault();
  if (event.repeat) return;
  keys.add(event.key);
  // Рестарт завершённой партии.
  if (event.key.toLowerCase() === 'r' && game.phase === 'over') restart();
});
addEventListener('keyup', (event) => keys.delete(event.key));

/** Снимок состояния клавиш левого игрока. */
function readInput() {
  return {
    left: keys.has('ArrowLeft'),
    right: keys.has('ArrowRight'),
    jump: keys.has('ArrowUp') || keys.has(' '),
  };
}

/** Начинает новую партию (новый seed для вариации подачи). */
function restart() {
  const fresh = createGame(Date.now() % 2147483647);
  Object.assign(game, fresh);
}

// ==== Игровой цикл ====
let last = performance.now();

function frame(now) {
  // dt в секундах; ограничиваем сверху, чтобы при потере фокуса
  // окна мяч не «телепортировался» на большой шаг.
  const dt = Math.min((now - last) / 1000, 1 / 30);
  last = now;

  step(game, dt, readInput());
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

  // Надпись победы.
  if (game.phase === 'over') {
    const who = game.winner === 'left' ? 'Вы победили!' : 'Победил ИИ.';
    ctx.fillText(`${who} Нажмите R для новой партии.`, COURT_W / 2, 70);
  }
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
