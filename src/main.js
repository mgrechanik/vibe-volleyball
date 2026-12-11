// Браузерная обвязка: рендер на canvas и игровой цикл.
import { createState, update, GAME_WIDTH, GAME_HEIGHT } from './game.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const state = createState();
let last = performance.now();

function frame(now) {
  // dt в секундах; ограничиваем сверху, чтобы при потере фокуса
  // окна объект не «телепортировался» на большой шаг.
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  update(state, dt);
  draw();

  requestAnimationFrame(frame);
}

function draw() {
  ctx.fillStyle = '#11111b';
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

  ctx.fillStyle = '#a6e3a1';
  ctx.fillRect(state.x, state.y, state.size, state.size);
}

requestAnimationFrame(frame);
