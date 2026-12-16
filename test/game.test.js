import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createGame, step, decideAiInput, PARAMS,
  DEFAULT_SETTINGS, SETTINGS_LIMITS, normalizeSettings, maxNetHeight,
} from '../src/game.js';

const P = PARAMS;
const IDLE = { left: false, right: false, jump: false };

/** Границы зон движения игроков (зеркальны относительно сетки). */
const ZONE_LEFT = {
  minX: P.HEAD_R,
  maxX: P.COURT_W / 2 - P.NET_W / 2 - P.HEAD_R,
};
const ZONE_RIGHT = {
  minX: P.COURT_W / 2 + P.NET_W / 2 + P.HEAD_R,
  maxX: P.COURT_W - P.HEAD_R,
};

/** Высота центра подвешенного мяча над полом. */
function hoverY() {
  return P.COURT_H - P.BODY_H - 2 * P.HEAD_R - P.HOVER_GAP - P.BALL_R;
}

/** Точка подвешивания мяча — центр зоны движения подающего. */
function serveX(side) {
  const zone = side === 'left' ? ZONE_LEFT : ZONE_RIGHT;
  return (zone.minX + zone.maxX) / 2;
}

/** Высота центра головы игрока на земле. */
const HEAD_Y = P.COURT_H - P.BODY_H - P.HEAD_R;
/** Высота мяча, на которой он касается головы стоящего игрока сверху. */
const STAND_CONTACT_Y = HEAD_Y - P.HEAD_R - P.BALL_R;
/** Высота мяча, на которой он касается головы в вершине прыжка. */
const JUMP_CONTACT_Y = STAND_CONTACT_Y
  - (P.JUMP_SPEED * P.JUMP_SPEED) / (2 * P.GRAVITY);

/** Состояние с мячом, поставленным вручную (для изолированных тестов). */
function rallyWithBall(overrides = {}) {
  const game = createGame();
  game.phase = 'rally';
  Object.assign(game.ball, overrides);
  return game;
}

/** Скорость мяча соответствует удару головой (средняя или увеличенная). */
function isHitSpeed(speed) {
  return Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6
    || Math.abs(speed - P.BALL_NORMAL_SPEED * P.COUNTER_MULT) < 1e-6;
}

test('createGame возвращает корректное начальное состояние партии', () => {
  const g = createGame();

  assert.deepEqual(g.score, { left: 0, right: 0 }, 'счёт должен быть 0:0');
  assert.equal(g.phase, 'serve', 'партия должна начинаться с подачи');
  assert.equal(g.winner, null, 'победителя ещё нет');
  assert.equal(g.players.left.y, P.COURT_H, 'левый игрок стоит на земле');
  assert.equal(g.players.right.y, P.COURT_H, 'правый игрок стоит на земле');
  assert.ok(g.players.left.x >= ZONE_LEFT.minX && g.players.left.x <= ZONE_LEFT.maxX,
    'левый игрок в своей зоне движения');
  assert.ok(g.players.right.x >= ZONE_RIGHT.minX && g.players.right.x <= ZONE_RIGHT.maxX,
    'правый игрок в своей зоне движения');
  // Мяч висит в точке подачи левого игрока с нулевой скоростью.
  assert.equal(g.ball.x, serveX('left'), 'мяч в точке подачи левого игрока');
  assert.equal(g.ball.y, hoverY(), 'мяч подвешен над уровнем головы');
  assert.equal(g.ball.vx, 0, 'мяч неподвижен до удара');
  assert.equal(g.ball.vy, 0, 'мяч неподвижен до удара');
  assert.deepEqual(g.params, P, 'параметры партии совпадают с блоком констант');
});

test('первая подача ждёт удара игрока', () => {
  const g = createGame(3);
  const x = g.ball.x;
  const y = g.ball.y;

  // Долго стоим без удара — мяч неподвижен, розыгрыш не начался.
  for (let i = 0; i < 240; i++) {
    step(g, P.SUBSTEP, IDLE, IDLE);
  }
  assert.equal(g.phase, 'serve', 'без удара розыгрыш не начинается');
  assert.equal(g.ball.x, x, 'мяч не двигается');
  assert.equal(g.ball.y, y, 'мяч не двигается');
});

test('подача после очка ждёт удара проигравшего без ограничения времени', () => {
  // Мяч упал на половине левого — очко правому, подаёт левый.
  const g = rallyWithBall({ x: P.COURT_W / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.score.right, 1, 'правый получил очко');
  assert.equal(g.serveSide, 'left', 'подаёт проигравший очко');
  assert.equal(g.phase, 'serve', 'партия перешла к новой подаче');
  assert.equal(g.ball.x, serveX('left'), 'мяч в точке подачи левого');
  assert.equal(g.ball.y, hoverY(), 'мяч подвешен');
  const bx = g.ball.x;
  const by = g.ball.y;

  // «Любое» время без прыжка подающего: 2 секунды ходьбы (в том числе
  // под мячом — голова его не задевает) и 2 секунды на месте.
  for (let i = 0; i < 240; i++) {
    step(g, P.SUBSTEP, { left: false, right: true, jump: false }, IDLE);
  }
  for (let i = 0; i < 240; i++) {
    step(g, P.SUBSTEP, IDLE, IDLE);
  }
  assert.equal(g.phase, 'serve', 'розыгрыш не начинается без удара подающего');
  assert.equal(g.ball.x, bx, 'мяч не двигается и не вылетает сам');
  assert.equal(g.ball.y, by, 'мяч не двигается и не вылетает сам');
});

test('удар головой запускает первую подачу', () => {
  const g = createGame(2);
  const jump = { left: false, right: false, jump: true };
  let steps = 0;

  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'удар головой запустил розыгрыш');
  assert.ok(steps < 200, 'подвешенный мяч достижим прыжком');
  // Мяч пришёл в движение со средней скоростью (удар по мячу без полёта
  // не считается встречным).
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6,
    'скорость подачи равна средней константе');
});

test('прыжок подающего после очка выполняет подачу', () => {
  // Мяч упал на половине левого — подача остаётся у левого игрока.
  const g = rallyWithBall({ x: P.COURT_W / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  step(g, P.SUBSTEP, IDLE, IDLE);

  const jump = { left: false, right: false, jump: true };
  let steps = 0;
  while (g.phase === 'serve' && steps < 300) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'прыжок подающего запустил розыгрыш');
  assert.ok(steps < 300, 'подача достижима прыжком');
});

test('изменение константы не ломает симуляцию', () => {
  // Та же логика, другие значения размеров и правил.
  const g = createGame(7, { NET_H: 80, BALL_R: 20, HEAD_R: 24, WIN_SCORE: 3 });
  // Граница зоны по константам этой партии, а не дефолтного блока.
  const zoneMinX = g.params.COURT_W / 2 + g.params.NET_W / 2 + g.params.HEAD_R;
  const jumping = { left: false, right: false, jump: true };
  const walking = { left: false, right: true, jump: false };
  for (let i = 0; i < 600; i++) {
    step(g, P.SUBSTEP, i % 60 < 30 ? jumping : walking, IDLE);
    assert.ok(g.ball.y - g.params.BALL_R <= g.params.COURT_H,
      'мяч не проваливается под пол');
    assert.ok(g.players.right.x >= zoneMinX,
      'правый игрок остаётся в своей зоне');
  }
  assert.ok(['serve', 'rally', 'over'].includes(g.phase),
    'фаза партии остаётся допустимой');
});

test('партия детерминирована при одинаковом seed', () => {
  const a = createGame(42);
  const b = createGame(42);
  const input = { left: false, right: false, jump: true };
  for (let i = 0; i < 240; i++) {
    step(a, P.SUBSTEP, input, IDLE);
    step(b, P.SUBSTEP, input, IDLE);
  }
  assert.deepEqual(a, b, 'одинаковый seed даёт одинаковую траекторию');
});

test('игрок не переходит сетку', () => {
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });

  for (let i = 0; i < 300; i++) {
    step(g, P.SUBSTEP, { left: false, right: true, jump: false }, IDLE);
  }
  assert.equal(g.players.left.x, ZONE_LEFT.maxX, 'игрок останавливается у сетки');
});

test('игрок останавливается у боковой стены', () => {
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });

  for (let i = 0; i < 300; i++) {
    step(g, P.SUBSTEP, { left: true, right: false, jump: false }, IDLE);
  }
  assert.equal(g.players.left.x, ZONE_LEFT.minX,
    'игрок останавливается, когда его фигура касается стены');
  assert.equal(g.players.left.x - P.HEAD_R, 0, 'голова касается стены');
});

test('игрок свободно проходит всю ширину своей половины', () => {
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });
  const visited = new Set();

  // От сетки к стене и обратно, без остановок на промежуточных границах.
  for (let i = 0; i < 200; i++) {
    step(g, P.SUBSTEP, { left: true, right: false, jump: false }, IDLE);
    visited.add(g.players.left.x);
  }
  assert.equal(g.players.left.x, ZONE_LEFT.minX, 'дошли до стены');
  for (let i = 0; i < 200; i++) {
    step(g, P.SUBSTEP, { left: false, right: true, jump: false }, IDLE);
    visited.add(g.players.left.x);
  }
  assert.equal(g.players.left.x, ZONE_LEFT.maxX, 'вернулись к сетке');
  assert.ok(visited.size > 100, 'движение не прерывалось на промежуточной границе');
});

test('ИИ не выходит за боковую стену', () => {
  // Мяч у самой правой стены — ИИ идёт к нему, но не покидает площадку.
  const g = rallyWithBall({ x: P.COURT_W - 10, y: 100, vx: 0, vy: 0 });
  let reached = false;

  for (let i = 0; i < 300 && g.phase === 'rally'; i++) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    assert.ok(g.players.right.x <= ZONE_RIGHT.maxX, 'ИИ не выходит за стену');
    if (g.players.right.x >= ZONE_RIGHT.maxX - P.AI_DEADZONE) reached = true;
  }
  assert.ok(reached, 'пока мяч падал у стены, ИИ дошёл до стены');
});

test('высота площадки не меняет остальную геометрию', () => {
  const low = createGame(1, { COURT_H: 500 });
  const high = createGame(1);

  assert.equal(high.params.COURT_H - high.ball.y, low.params.COURT_H - low.ball.y,
    'точка подвешивания подачи на той же высоте над полом');
  assert.equal(high.ball.x, low.ball.x, 'точка подачи по x не сместилась');
  assert.equal(high.params.NET_H, low.params.NET_H, 'высота сетки не изменилась');
  assert.ok(high.params.COURT_H - high.params.NET_H
    > low.params.COURT_H - low.params.NET_H,
  'над сеткой стало больше места');
});

test('прыжок с земли поднимает игрока', () => {
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });
  assert.equal(g.players.left.y, P.COURT_H, 'игрок на земле до прыжка');

  step(g, P.SUBSTEP, { left: false, right: false, jump: true }, IDLE);
  assert.ok(g.players.left.y < P.COURT_H, 'игрок поднялся над полом');
  assert.ok(g.players.left.vy < 0, 'вертикальная скорость направлена вверх');
});

test('гравитация возвращает игрока на землю', () => {
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });

  step(g, P.SUBSTEP, { left: false, right: false, jump: true }, IDLE);
  assert.ok(g.players.left.y < P.COURT_H, 'игрок в воздухе');

  let steps = 0;
  while (g.players.left.y < P.COURT_H && steps < 500) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    steps++;
  }
  assert.equal(g.players.left.y, P.COURT_H, 'игрок приземлился');
  assert.equal(g.players.left.vy, 0, 'вертикальная скорость погашена');
});

test('начальная скорость прыжка равна JUMP_SPEED', () => {
  // Обе клавиши прыжка (↑ и Пробел) в src/main.js дают одну и ту же команду
  // jump, поэтому прыжок определяется только константой JUMP_SPEED.
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });

  step(g, P.SUBSTEP, { left: false, right: false, jump: true }, IDLE);
  // После первого подшага к скорости прыжка добавляется шаг гравитации.
  const expected = -P.JUMP_SPEED + P.GRAVITY * P.SUBSTEP;
  assert.ok(Math.abs(g.players.left.vy - expected) < 1e-6,
    'прыжок с земли даёт скорость JUMP_SPEED');
});

test('высота прыжка равна JUMP_SPEED² / (2·GRAVITY)', () => {
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });

  let maxHeight = 0;
  let steps = 0;
  step(g, P.SUBSTEP, { left: false, right: false, jump: true }, IDLE);
  while (g.players.left.y < P.COURT_H && steps < 500) {
    maxHeight = Math.max(maxHeight, P.COURT_H - g.players.left.y);
    step(g, P.SUBSTEP, IDLE, IDLE);
    steps++;
  }
  const expected = (P.JUMP_SPEED * P.JUMP_SPEED) / (2 * P.GRAVITY);
  // Погрешность — дискретность подшага (полунеявный Эйлер).
  assert.ok(Math.abs(maxHeight - expected) < 5,
    `высота прыжка ${maxHeight.toFixed(1)} px, ожидалось ${expected.toFixed(1)} px`);
});

test('повторный прыжок в воздухе невозможен', () => {
  const g = rallyWithBall({ x: P.COURT_W / 2, y: 100, vx: 0, vy: 0 });

  step(g, P.SUBSTEP, { left: false, right: false, jump: true }, IDLE);
  const vyInAir = g.players.left.vy;

  step(g, P.SUBSTEP, { left: false, right: false, jump: true }, IDLE);
  const expected = vyInAir + P.GRAVITY * P.SUBSTEP;
  assert.ok(Math.abs(g.players.left.vy - expected) < 1e-6,
    'в воздухе на прыжковую скорость действует только гравитация');
});

test('мяч отскакивает от боковой стены', () => {
  const g = rallyWithBall({ x: P.BALL_R, y: 250, vx: -200, vy: 0 });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.ok(g.ball.vx > 0, 'скорость по x развернулась');
  assert.equal(Math.abs(g.ball.vx), 200, 'модуль скорости сохранился');
  assert.ok(g.ball.x - P.BALL_R >= 0, 'мяч не вышел за площадку');
});

test('мяч отскакивает от потолка', () => {
  const g = rallyWithBall({ x: 300, y: P.BALL_R, vx: 0, vy: -100 });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.ok(g.ball.vy > 0, 'скорость по y развернулась');
  assert.ok(g.ball.y - P.BALL_R >= 0, 'мяч не вышел за площадку');
});

test('мяч отскакивает от сетки ниже её верхнего края', () => {
  const netLeft = (P.COURT_W - P.NET_W) / 2;
  const g = rallyWithBall({ x: netLeft - P.BALL_R - 1, y: P.COURT_H - 50, vx: 200, vy: 0 });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.ok(g.ball.vx < 0, 'горизонтальная скорость развернулась');
  assert.equal(Math.abs(g.ball.vx), 200, 'отскок от сетки не меняет модуль скорости');
  assert.ok(g.ball.x + P.BALL_R <= netLeft, 'мяч не пересёк сетку');
});

test('мяч летит над сеткой без изменения скорости', () => {
  const netLeft = (P.COURT_W - P.NET_W) / 2;
  const g = rallyWithBall({ x: netLeft - 5, y: P.COURT_H - P.NET_H - 100, vx: -200, vy: 0 });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.ball.vx, -200, 'горизонтальная скорость не изменилась');
});

test('пассивное касание головы — средняя скорость', () => {
  const g = rallyWithBall({
    x: P.COURT_W / 4,
    y: STAND_CONTACT_Y + 2,
    vx: 0,
    vy: 100,
  });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.ok(g.ball.vy < 0, 'мяч отскочил вверх');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6,
    'стоящий игрок отправляет мяч со средней скоростью');
  assert.ok(g.ball.y >= STAND_CONTACT_Y, 'мяч не прошёл сквозь игрока');
});

test('пассивное касание сбрасывает увеличенную скорость', () => {
  // Мяч летит вниз с увеличенной скоростью, игрок стоит на месте.
  const g = rallyWithBall({
    x: P.COURT_W / 4,
    y: STAND_CONTACT_Y + 2,
    vx: 0,
    vy: P.BALL_NORMAL_SPEED * P.COUNTER_MULT,
  });

  step(g, P.SUBSTEP, IDLE, IDLE);
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6,
    'пассивное касание задаёт мячу среднюю скорость');
  assert.ok(g.ball.vy < 0, 'мяч отскочил вверх');
});

test('встречный удар — увеличенная скорость', () => {
  // Мяч падает на игрока, игрок в прыжке летит ему навстречу.
  const g = rallyWithBall({ x: P.COURT_W / 4, y: P.COURT_H - 60 - P.BODY_H - 2 * P.HEAD_R - P.BALL_R + 2, vx: 0, vy: 100 });
  g.players.left.y = P.COURT_H - 60;
  g.players.left.vy = -600;

  step(g, P.SUBSTEP, IDLE, IDLE);
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED * P.COUNTER_MULT) < 1e-6,
    'встречный удар отправляет мяч с множителем');
  assert.ok(g.ball.vy < 0, 'мяч отскочил вверх');
});

test('скорость встречного удара не накапливается', () => {
  // Входящая скорость не влияет на исходящую: хоть 100, хоть 800 —
  // после встречного удара скорость одна и та же.
  for (const incoming of [100, 800]) {
    const g = rallyWithBall({ x: P.COURT_W / 4, y: P.COURT_H - 60 - P.BODY_H - 2 * P.HEAD_R - P.BALL_R + 2, vx: 0, vy: incoming });
    g.players.left.y = P.COURT_H - 60;
    g.players.left.vy = -600;

    step(g, P.SUBSTEP, IDLE, IDLE);
    const speed = Math.hypot(g.ball.vx, g.ball.vy);
    assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED * P.COUNTER_MULT) < 1e-6,
      `встречный удар при входящей ${incoming} даёт множитель без умножения`);
  }
});

test('мяч не достигает игрока — скорость не меняется от коллизии', () => {
  // Мяч между игроками, вдали от обеих голов и от сетки.
  const g = rallyWithBall({ x: P.COURT_W / 2 - 100, y: P.COURT_H - P.BODY_H, vx: 50, vy: 0 });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.ball.vx, 50, 'горизонтальная скорость не изменилась');
});

test('удар с движением к сетке отправляет мяч сопернику', () => {
  const g = rallyWithBall({
    x: P.COURT_W / 4,
    y: STAND_CONTACT_Y + 2,
    vx: 0,
    vy: 100,
  });

  step(g, P.SUBSTEP, { left: false, right: true, jump: false }, IDLE);
  assert.ok(g.ball.vx > 0, 'горизонтальная скорость направлена к сетке');
  assert.ok(g.ball.vy < 0, 'мяч летит вверх');
});

test('удар на месте отправляет мяч вертикально вверх', () => {
  const g = rallyWithBall({
    x: P.COURT_W / 4,
    y: STAND_CONTACT_Y + 2,
    vx: 0,
    vy: 100,
  });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.ball.vx, 0, 'горизонтальная скорость равна нулю');
  assert.ok(g.ball.vy < 0, 'мяч летит вверх');
});

test('удар с движением от сетки отправляет мяч к своей стене', () => {
  const g = rallyWithBall({
    x: P.COURT_W / 4,
    y: STAND_CONTACT_Y + 2,
    vx: 0,
    vy: 100,
  });

  step(g, P.SUBSTEP, { left: true, right: false, jump: false }, IDLE);
  assert.ok(g.ball.vx < 0, 'горизонтальная скорость направлена от сетки');
  assert.ok(g.ball.vy < 0, 'мяч летит вверх');
});

test('соседние позиции дают близкий результат', () => {
  // Один и тот же удар с разницей в позиции на 6 px: точка падения
  // отличается незначительно. ИИ стоит у стены и в розыгрыш не вмешивается.
  const lands = [];
  for (const shift of [0, 6]) {
    const g = createGame(2026, { AI_SPEED: 0 });
    g.phase = 'rally';
    g.players.right.x = ZONE_RIGHT.maxX;
    Object.assign(g.ball, {
      x: P.COURT_W / 4 + shift,
      y: STAND_CONTACT_Y + 2,
      vx: 0,
      vy: 100,
    });
    let lastX = g.ball.x;
    let t = 0;
    while (g.phase === 'rally' && t < 10) {
      lastX = g.ball.x;
      step(g, P.SUBSTEP, { left: false, right: true, jump: false }, IDLE);
      t += P.SUBSTEP;
    }
    lands.push(lastX);
  }
  assert.ok(lands[0] > P.COURT_W / 2, 'мяч перелетел сетку');
  assert.ok(Math.abs(lands[0] - lands[1]) < 60,
    `точки падения отличаются на ${Math.abs(lands[0] - lands[1]).toFixed(0)} px`);
});

test('мяч упал на половине правого — очко левому', () => {
  const g = rallyWithBall({ x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.score.left, 1, 'левый игрок получил очко');
  assert.equal(g.phase, 'serve', 'партия перешла к новой подаче');
  assert.equal(g.serveSide, 'right', 'подачу выполняет проигравший очко');
  assert.equal(g.ball.x, serveX('right'), 'мяч в точке подачи правого');
  assert.equal(g.ball.vx, 0, 'новая подача ждёт удара с нулевой скоростью');
});

test('мяч упал на половине левого — очко правому', () => {
  const g = rallyWithBall({ x: P.COURT_W / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.score.right, 1, 'правый игрок получил очко');
  assert.equal(g.serveSide, 'left', 'подаёт проигравший очко');
});

test('победа при счёте 11:9', () => {
  const g = rallyWithBall({ x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  g.score.left = 10;
  g.score.right = 9;

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.score.left, 11, 'левый набрал 11-е очко');
  assert.equal(g.phase, 'over', 'партия завершена');
  assert.equal(g.winner, 'left', 'левый игрок объявлен победителем');

  // Счёт заморожен до новой партии.
  const frozen = JSON.stringify(g.score);
  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(JSON.stringify(g.score), frozen, 'счёт не изменился');
});

test('при 11:10 партия продолжается до разницы в 2 очка', () => {
  const g = rallyWithBall({ x: P.COURT_W / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  g.score.left = 11;
  g.score.right = 10;

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.score.right, 11, 'правый сравнял счёт');
  assert.notEqual(g.phase, 'over', 'партия не завершена при разнице менее 2');
  assert.equal(g.winner, null, 'победитель ещё не определён');
});

test('ИИ движется к точке, где мяч окажется на высоте удара', () => {
  // Мяч летит на половину ИИ и придёт на высоту удара левее игрока.
  const g = rallyWithBall({ x: 450, y: 150, vx: 100, vy: 0 });
  g.players.right.x = 700;

  const input = decideAiInput(g, 'right');
  assert.equal(input.left, true, 'точка удара левее игрока — ИИ идёт влево');
  assert.equal(input.right, false);
});

test('ИИ учитывает отскок мяча от стены', () => {
  // Мяч уходит к правой стене и вернётся левее текущей позиции ИИ.
  const g = rallyWithBall({ x: 700, y: 150, vx: 300, vy: 0 });
  g.players.right.x = 700;

  const input = decideAiInput(g, 'right');
  assert.equal(input.left, true, 'ИИ идёт к точке после отскока, а не к текущей позиции мяча');
  assert.equal(input.right, false);
});

test('ИИ возвращается к центру, когда мяч у человека', () => {
  const homeX = (ZONE_RIGHT.minX + ZONE_RIGHT.maxX) / 2;
  const g = rallyWithBall({ x: 200, y: P.COURT_H - P.BODY_H, vx: -100, vy: 0 });
  g.players.right.x = 700;

  const input = decideAiInput(g, 'right');
  assert.equal(input.left, true, 'мяч уходит от ИИ — он возвращается к центру');

  g.players.right.x = homeX;
  const inputHome = decideAiInput(g, 'right');
  assert.equal(inputHome.left, false, 'в центре своей зоны ИИ стоит');
  assert.equal(inputHome.right, false);
});

test('ИИ не покидает свою зону при погоне за мячом', () => {
  const g = rallyWithBall({ x: ZONE_RIGHT.minX + 5, y: P.COURT_H - 50, vx: 0, vy: 0 });

  for (let i = 0; i < 200; i++) {
    step(g, P.SUBSTEP, IDLE, IDLE);
  }
  assert.ok(g.players.right.x >= ZONE_RIGHT.minX,
    'правый игрок не пересекает сетку');
  assert.ok(g.players.right.x <= ZONE_RIGHT.maxX,
    'правый игрок не выходит за стену');
});

test('ИИ прыгает, когда мяч придёт на высоту удара к вершине прыжка', () => {
  // Мяч придёт на высоту удара ровно к моменту вершины прыжка: стартовая
  // скорость рассчитана из текущей константы JUMP_SPEED.
  const timeToApex = P.JUMP_SPEED / P.GRAVITY;
  const startY = 200;
  const vy = (JUMP_CONTACT_Y - startY
    - (P.GRAVITY * timeToApex * timeToApex) / 2) / timeToApex;
  const g = rallyWithBall({ x: 600, y: startY, vx: 0, vy });
  g.players.right.x = 600;

  const input = decideAiInput(g, 'right');
  assert.equal(input.jump, true, 'мяч достижим в прыжке — ИИ прыгает');
});

test('прыжок ИИ рассчитывается по текущей скорости прыжка', () => {
  // Увеличенная скорость прыжка: ИИ выходит в верхнюю точку к моменту контакта.
  const g = createGame(1, { JUMP_SPEED: 700 });
  g.phase = 'rally';
  const pp = g.params;
  const timeToApex = pp.JUMP_SPEED / pp.GRAVITY;
  const apex = (pp.JUMP_SPEED * pp.JUMP_SPEED) / (2 * pp.GRAVITY);
  const jumpY = pp.COURT_H - pp.BODY_H - pp.HEAD_R - apex - pp.HEAD_R - pp.BALL_R;
  const startY = 200;
  const vy = (jumpY - startY - (pp.GRAVITY * timeToApex * timeToApex) / 2) / timeToApex;
  Object.assign(g.ball, { x: 600, y: startY, vx: 0, vy });
  g.players.right.x = 600;

  assert.equal(decideAiInput(g, 'right').jump, true,
    'мяч придёт к вершине прыжка — ИИ прыгает');

  // Симулируем до касания: голова должна оказаться в верхней точке прыжка.
  let touched = false;
  let t = 0;
  while (g.phase === 'rally' && t < 5 && !touched) {
    const before = Math.hypot(g.ball.vx, g.ball.vy);
    step(g, pp.SUBSTEP, IDLE, IDLE);
    const after = Math.hypot(g.ball.vx, g.ball.vy);
    if (isHitSpeed(after) && !isHitSpeed(before)) touched = true;
    t += pp.SUBSTEP;
  }
  assert.ok(touched, 'ИИ коснулся мяча головой');
  const headHeight = pp.COURT_H - g.players.right.y;
  assert.ok(Math.abs(headHeight - apex) < 20,
    `голова на высоте ${headHeight.toFixed(0)} px при вершине прыжка ${apex.toFixed(0)} px`);
});

test('ИИ не прыгает, когда мяч далеко', () => {
  const g = rallyWithBall({ x: 440, y: 50, vx: 0, vy: 0 });
  g.players.right.x = 752;

  const input = decideAiInput(g, 'right');
  assert.equal(input.jump, false, 'мяч далеко — прыжок не нужен');
});

test('при своей подаче ИИ идёт к точке отталкивания и прыгает', () => {
  // Мяч упал на половине правого — очко левому, подача у ИИ.
  const g = rallyWithBall({ x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.serveSide, 'right', 'подаёт ИИ');
  assert.equal(g.ball.x, serveX('right'), 'мяч в точке подачи ИИ');

  // Левее точки отталкивания — идём вправо к ней, прыгать рано.
  g.players.right.x = 500;
  let input = decideAiInput(g, 'right');
  assert.equal(input.right, true, 'ИИ идёт к точке отталкивания');
  assert.equal(input.left, false);
  assert.equal(input.jump, false, 'прыгать ещё рано');

  // В точке отталкивания — прыжок с разбегом к сетке.
  g.players.right.x = Math.min(g.ball.x + P.AI_SERVE_TAKEOFF, ZONE_RIGHT.maxX);
  input = decideAiInput(g, 'right');
  assert.equal(input.jump, true, 'в точке отталкивания ИИ прыгает');
  assert.equal(input.left, true, 'разбег направлен к сетке');
});

test('в воздухе при своей подаче ИИ бежит к сетке', () => {
  const g = rallyWithBall({ x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  step(g, P.SUBSTEP, IDLE, IDLE);

  // Игрок уже в прыжке и миновал точку отталкивания.
  g.players.right.x = g.ball.x - 100;
  g.players.right.y = P.COURT_H - 60;

  const input = decideAiInput(g, 'right');
  assert.equal(input.left, true, 'в воздухе ИИ бежит к сетке, а не к точке отталкивания');
  assert.equal(input.right, false);
});

test('при чужой подаче ИИ не прыгает', () => {
  const g = createGame(1); // подача левого: мяч висит на чужой половине
  g.players.right.x = serveX('right');

  const input = decideAiInput(g, 'right');
  assert.equal(input.jump, false, 'чужая подача — прыгать не нужно');
  assert.equal(input.left, false, 'в центре своей зоны ИИ стоит');
  assert.equal(input.right, false);
});

test('ИИ сам выполняет свою подачу: мяч уходит на половину человека', () => {
  // Мяч упал на половине правого — очко левому, подача у ИИ.
  const g = rallyWithBall({ x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  step(g, P.SUBSTEP, IDLE, IDLE);
  g.players.left.x = ZONE_LEFT.minX; // человек у стены и в розыгрыш не вмешивается

  // ИИ подходит, прыгает и бьёт по мячу.
  let steps = 0;
  while (g.phase === 'serve' && steps < 600) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'подача ИИ запустила розыгрыш');
  assert.ok(steps < 600, 'подача ИИ занимает ограниченное время');
  assert.ok(g.ball.vx < 0, 'после подачи ИИ мяч летит в сторону соперника');

  // Мяч перелетает сетку и падает на половине человека — очко ИИ.
  let t = 0;
  while (g.phase === 'rally' && t < 15) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.score.right, 1, 'мяч упал на половине человека');
});

test('удар ИИ отправляет мяч сопернику', () => {
  const g = rallyWithBall({ x: 600, y: 120, vx: 0, vy: 0 });
  g.players.right.x = 600;

  let touched = false;
  let t = 0;
  while (g.phase === 'rally' && t < 10 && !touched) {
    const before = Math.hypot(g.ball.vx, g.ball.vy);
    step(g, P.SUBSTEP, IDLE, IDLE);
    const after = Math.hypot(g.ball.vx, g.ball.vy);
    if (isHitSpeed(after) && !isHitSpeed(before)) touched = true;
    t += P.SUBSTEP;
  }
  assert.ok(touched, 'ИИ коснулся мяча головой');
  assert.ok(g.ball.vx < 0, 'мяч летит к сетке');
  assert.ok(g.ball.vy < 0, 'мяч летит вверх');
});

test('ИИ не жонглирует на своей половине', () => {
  const g = rallyWithBall({ x: 600, y: 120, vx: 0, vy: 0 });
  g.players.right.x = 600;

  let touches = 0;
  let crossed = false;
  let t = 0;
  while (g.phase === 'rally' && t < 10 && !crossed && touches < 3) {
    const before = Math.hypot(g.ball.vx, g.ball.vy);
    step(g, P.SUBSTEP, IDLE, IDLE);
    const after = Math.hypot(g.ball.vx, g.ball.vy);
    if (isHitSpeed(after) && !isHitSpeed(before)) touches++;
    if (g.ball.x < P.COURT_W / 2) crossed = true;
    t += P.SUBSTEP;
  }
  assert.equal(touches, 1, 'ИИ коснулся мяча один раз');
  assert.ok(crossed, 'после первого же удара мяч ушёл на половину человека');
});

test('решения ИИ детерминированы', () => {
  const g = rallyWithBall({ x: 610, y: P.COURT_H - P.BODY_H - P.HEAD_R - 20, vx: 0, vy: 0 });
  g.players.right.x = 650;

  assert.deepEqual(decideAiInput(g, 'right'), decideAiInput(g, 'right'),
    'одинаковое состояние — одинаковые команды');
});

// ==== Правило касаний ====

/** Состояние розыгрыша без ИИ: обеими сторонами управляют люди. */
function rallyWithoutAi(overrides = {}) {
  const game = createGame(2026, {}, { mode: 'vs-human' });
  game.phase = 'rally';
  Object.assign(game.ball, overrides);
  return game;
}

test('три касания допустимы', () => {
  // Мяч падает на голову стоящего левого игрока и взлетает вертикально:
  // каждое падение — новое касание той же стороны.
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });

  let t = 0;
  while (g.phase === 'rally' && g.touches.left < 3 && t < 20) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.touches.left, 3, 'сторона сделала три касания');
  assert.deepEqual(g.score, { left: 0, right: 0 }, 'очко не начислено');
  assert.equal(g.phase, 'rally', 'розыгрыш продолжается');
});

test('четвёртое касание — проигрыш очка', () => {
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });

  let t = 0;
  while (g.phase === 'rally' && t < 30) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.score.right, 1, 'очко получает соперник');
  assert.equal(g.phase, 'serve', 'мяч подвешен для новой подачи');
  assert.equal(g.serveSide, 'left', 'подаёт проигравшая сторона');
  assert.equal(g.ball.x, serveX('left'), 'мяч в точке подачи проигравшей стороны');
  assert.deepEqual(g.touches, { left: 0, right: 0 }, 'счётчики обнулены');
});

test('подача считается первым касанием', () => {
  const g = createGame(2);
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'удар подачи запустил розыгрыш');
  assert.equal(g.touches.left, 1, 'удар подачи — первое касание подающего');
  assert.equal(g.touches.right, 0, 'счётчик соперника не тронут');
});

test('перелёт через сетку обнуляет счётчик', () => {
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });

  step(g, P.SUBSTEP, { left: false, right: true, jump: false }, IDLE);
  assert.equal(g.touches.left, 1, 'удар с движением к сетке');

  let t = 0;
  while (g.phase === 'rally' && g.ball.x < P.COURT_W / 2 && t < 10) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.ok(g.ball.x >= P.COURT_W / 2, 'мяч перелетел сетку');
  assert.equal(g.touches.left, 0, 'счётчик стороны обнулён');
});

test('касание соперника обнуляет счётчик', () => {
  const g = rallyWithoutAi({
    x: (P.COURT_W * 3) / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });
  g.touches.left = 2;

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.touches.right, 1, 'соперник коснулся мяча');
  assert.equal(g.touches.left, 0, 'счётчик другой стороны обнулён');
});

test('счётчики сторон независимы', () => {
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });

  // Левая сторона делает два касания.
  let t = 0;
  while (g.phase === 'rally' && g.touches.left < 2 && t < 20) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.touches.left, 2, 'левая сторона сделала два касания');

  // Мяч перелетает сетку.
  Object.assign(g.ball, { x: P.COURT_W / 2 - 20, y: 150, vx: 300, vy: -100 });
  while (g.phase === 'rally' && g.ball.x < P.COURT_W / 2 && t < 30) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.touches.left, 0, 'после перелёта счётчик левой стороны обнулён');

  // Правая сторона делает три касания — проигрыша нет.
  Object.assign(g.ball, {
    x: (P.COURT_W * 3) / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });
  while (g.phase === 'rally' && g.touches.right < 3 && t < 60) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.touches.right, 3, 'правая сторона сделала три касания');
  assert.deepEqual(g.score, { left: 0, right: 0 }, 'проигрыша нет');
  assert.equal(g.phase, 'rally', 'розыгрыш продолжается');
});

test('касание без удара не считается', () => {
  // Мяч соприкасается с головой, уже уходя от неё: скорость не меняется.
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: -300,
  });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.touches.left, 0, 'соприкосновение без удара не считается');
  assert.ok(g.ball.vy < 0, 'мяч продолжает уходить вверх');
});

// ==== Режимы партии ====

test('режим и сторона человека задаются при создании партии', () => {
  const g = createGame();
  assert.equal(g.mode, 'vs-ai', 'по умолчанию — против компьютера');
  assert.equal(g.humanSide, 'left', 'по умолчанию человек играет слева');

  const two = createGame(1, {}, { mode: 'vs-human', humanSide: 'right' });
  assert.equal(two.mode, 'vs-human');
  assert.equal(two.humanSide, 'right');
});

test('партия против компьютера: человек управляет выбранной стороной', () => {
  const g = createGame(1, {}, { mode: 'vs-ai', humanSide: 'right' });
  const startX = g.players.right.x;
  for (let i = 0; i < 60; i++) {
    step(g, P.SUBSTEP, IDLE, { left: true, right: false, jump: false });
  }
  assert.ok(g.players.right.x < startX, 'правая сторона выполняет команды человека');

  // Ввод человека на сторону ИИ игнорируется: левый игрок идёт по решению ИИ.
  const h = createGame(1, {}, { mode: 'vs-ai', humanSide: 'right' });
  const aiStart = h.players.left.x;
  for (let i = 0; i < 15; i++) {
    step(h, P.SUBSTEP, { left: false, right: true, jump: false }, IDLE);
  }
  assert.ok(h.players.left.x < aiStart,
    'сторона ИИ движется по решению ИИ, а не по вводу человека');
});

test('партия на двоих: обеими сторонами управляют люди, ИИ не участвует', () => {
  const g = createGame(1, {}, { mode: 'vs-human' });
  g.phase = 'rally';
  Object.assign(g.ball, { x: 600, y: 120, vx: 0, vy: 0 });

  const rightX = g.players.right.x;
  for (let i = 0; i < 60; i++) {
    step(g, P.SUBSTEP, IDLE, IDLE);
  }
  assert.equal(g.players.right.x, rightX, 'без ввода правый игрок стоит — ИИ не вмешивается');

  const leftX = g.players.left.x;
  for (let i = 0; i < 20; i++) {
    step(g, P.SUBSTEP, { left: false, right: true, jump: false },
      { left: true, right: false, jump: false });
  }
  assert.ok(g.players.left.x > leftX, 'левая сторона выполняет команду человека');
  assert.ok(g.players.right.x < rightX, 'правая сторона выполняет команду человека');
});

test('одинаковая скорость игроков на двоих', () => {
  const g = createGame(1, {}, { mode: 'vs-human' });
  const leftX = g.players.left.x;
  const rightX = g.players.right.x;

  for (let i = 0; i < 20; i++) {
    step(g, P.SUBSTEP, { left: false, right: true, jump: false },
      { left: true, right: false, jump: false });
  }
  const leftShift = g.players.left.x - leftX;
  const rightShift = rightX - g.players.right.x;
  assert.ok(Math.abs(leftShift - rightShift) < 1e-9,
    'оба игрока прошли одинаковое расстояние');
  assert.ok(Math.abs(leftShift - P.PLAYER_SPEED * 20 * P.SUBSTEP) < 1e-6,
    'скорость движения равна PLAYER_SPEED');
});

// ==== ИИ на любой стороне ====

test('ИИ на левой половине: удар отправляет мяч сопернику', () => {
  const g = createGame(1, {}, { mode: 'vs-ai', humanSide: 'right' });
  g.phase = 'rally';
  Object.assign(g.ball, { x: 200, y: 120, vx: 0, vy: 0 });
  g.players.left.x = 200;

  let touched = false;
  let t = 0;
  while (g.phase === 'rally' && t < 10 && !touched) {
    const before = Math.hypot(g.ball.vx, g.ball.vy);
    step(g, P.SUBSTEP, IDLE, IDLE);
    const after = Math.hypot(g.ball.vx, g.ball.vy);
    if (isHitSpeed(after) && !isHitSpeed(before)) touched = true;
    t += P.SUBSTEP;
  }
  assert.ok(touched, 'ИИ коснулся мяча головой');
  assert.ok(g.ball.vx > 0, 'мяч летит к сетке');
  assert.ok(g.ball.vy < 0, 'мяч летит вверх');
  assert.equal(g.touches.left, 1, 'касание ИИ учтено');
});

test('своя подача ИИ на левой половине', () => {
  const g = createGame(1, {}, { mode: 'vs-ai', humanSide: 'right' });
  g.players.right.x = ZONE_RIGHT.maxX; // человек у стены и в розыгрыш не вмешивается

  let steps = 0;
  while (g.phase === 'serve' && steps < 600) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'подача ИИ запустила розыгрыш');
  assert.ok(steps < 600, 'подача ИИ занимает ограниченное время');
  assert.ok(g.ball.vx > 0, 'после подачи ИИ мяч летит в сторону соперника');

  let t = 0;
  while (g.phase === 'rally' && t < 15) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.score.left, 1, 'мяч упал на половине человека');
});

test('зеркальная симметрия решений ИИ', () => {
  function scenario(side) {
    const g = createGame(1, {}, {
      mode: 'vs-ai',
      humanSide: side === 'left' ? 'right' : 'left',
    });
    g.phase = 'rally';
    const mirror = (x) => (side === 'left' ? P.COURT_W - x : x);
    Object.assign(g.ball, {
      x: mirror(650),
      y: 150,
      vx: side === 'left' ? -120 : 120,
      vy: 0,
    });
    g.players[side].x = mirror(700);
    return g;
  }

  const right = decideAiInput(scenario('right'), 'right');
  const left = decideAiInput(scenario('left'), 'left');
  assert.equal(left.jump, right.jump, 'прыжок совпадает');
  assert.equal(left.left, right.right, 'движение влево зеркально движению вправо');
  assert.equal(left.right, right.left, 'движение вправо зеркально движению влево');
});

test('три касания ИИ допустимы', () => {
  const g = rallyWithBall({ x: 600, y: 120, vx: 0, vy: 0 });
  g.players.right.x = 600;
  g.touches.right = 2; // ИИ уже коснулся мяча два раза

  let touched = false;
  let t = 0;
  while (g.phase === 'rally' && t < 10 && !touched) {
    const before = Math.hypot(g.ball.vx, g.ball.vy);
    step(g, P.SUBSTEP, IDLE, IDLE);
    const after = Math.hypot(g.ball.vx, g.ball.vy);
    if (isHitSpeed(after) && !isHitSpeed(before)) touched = true;
    t += P.SUBSTEP;
  }
  assert.ok(touched, 'ИИ коснулся мяча головой');
  assert.equal(g.touches.right, 3, 'третье касание ИИ не проигрывает очко');
  assert.deepEqual(g.score, { left: 0, right: 0 }, 'очко не начислено');
});

test('четвёртое касание ИИ — проигрыш очка', () => {
  const g = rallyWithBall({ x: 600, y: 120, vx: 0, vy: 0 });
  g.players.right.x = 600;
  g.touches.right = 3; // ИИ уже коснулся мяча три раза

  let t = 0;
  while (g.phase === 'rally' && t < 10) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.score.left, 1, 'очко получает сторона человека');
  assert.equal(g.phase, 'serve', 'мяч подвешен для новой подачи');
  assert.equal(g.serveSide, 'right', 'подаёт сторона ИИ');
});

// ==== Настройки игры ====

test('настройки по умолчанию — текущие размеры площадки и скорость 1x', () => {
  const defaults = { halfWidth: 400, courtHeight: 600, netHeight: 280, speed: 1 };
  assert.deepEqual(DEFAULT_SETTINGS, defaults, 'значения по умолчанию');
  assert.equal(P.GAME_SPEED, 1, 'скорость игры в блоке констант — 1');

  for (const raw of [undefined, null, {}, 'abc',
    { halfWidth: '', courtHeight: 'abc', netHeight: null, speed: 'x' }]) {
    assert.deepEqual(normalizeSettings(raw), defaults,
      `нечисловые значения дают значения по умолчанию (${JSON.stringify(raw)})`);
  }
});

test('пределы настроек: половина 300–600, высота 500–900, сетка 150–400', () => {
  assert.deepEqual(SETTINGS_LIMITS.halfWidth, { min: 300, max: 600 });
  assert.deepEqual(SETTINGS_LIMITS.courtHeight, { min: 500, max: 900 });
  assert.deepEqual(SETTINGS_LIMITS.netHeight, { min: 150, max: 400, gap: 200 });
  assert.deepEqual(SETTINGS_LIMITS.speeds, [1, 1.5, 2]);
});

test('значение выше предела заменяется ближайшим допустимым', () => {
  assert.deepEqual(normalizeSettings({ halfWidth: 1000, courtHeight: 2000 }),
    { halfWidth: 600, courtHeight: 900, netHeight: 280, speed: 1 });
});

test('значение ниже предела заменяется ближайшим допустимым', () => {
  assert.deepEqual(normalizeSettings({ halfWidth: 100, courtHeight: 200 }),
    { halfWidth: 300, courtHeight: 500, netHeight: 280, speed: 1 });
});

test('верхний предел сетки — меньшее из «высота − 200» и 400', () => {
  assert.equal(normalizeSettings({ courtHeight: 500, netHeight: 500 }).netHeight, 300,
    'при высоте 500 сетка не выше 300');
  assert.equal(normalizeSettings({ courtHeight: 600, netHeight: 500 }).netHeight, 400,
    'при высоте 600 сетка не выше 400');
  assert.equal(normalizeSettings({ courtHeight: 900, netHeight: 500 }).netHeight, 400,
    'при высоте 900 сетка не выше 400');
  assert.equal(maxNetHeight(500), 300);
  assert.equal(maxNetHeight(600), 400);
  assert.equal(maxNetHeight(700), 400);
  assert.equal(maxNetHeight(900), 400);
});

test('нижний предел сетки — 150 px', () => {
  assert.equal(normalizeSettings({ netHeight: 50 }).netHeight, 150);
});

test('дробное значение округляется до целого', () => {
  assert.equal(normalizeSettings({ halfWidth: 400.7 }).halfWidth, 401);
  assert.equal(normalizeSettings({ halfWidth: 400.2 }).halfWidth, 400);
  assert.equal(normalizeSettings({ courtHeight: 599.5 }).courtHeight, 600);
  assert.equal(normalizeSettings({ netHeight: 199.5 }).netHeight, 200);
});

test('допустимы только скорости 1, 1,5 и 2', () => {
  assert.equal(normalizeSettings({ speed: 1 }).speed, 1);
  assert.equal(normalizeSettings({ speed: 1.5 }).speed, 1.5);
  assert.equal(normalizeSettings({ speed: 2 }).speed, 2);
  for (const speed of [0, 3, 1.2, -1, Infinity, NaN]) {
    assert.equal(normalizeSettings({ speed }).speed, 1, `скорость ${speed} недопустима`);
  }
});

test('значения из полей формы (строки) распознаются', () => {
  assert.deepEqual(normalizeSettings({
    halfWidth: '500', courtHeight: '800', netHeight: '200', speed: '2',
  }), { halfWidth: 500, courtHeight: 800, netHeight: 200, speed: 2 });
  assert.equal(normalizeSettings({ halfWidth: ' 450 ' }).halfWidth, 450,
    'пробелы вокруг числа не мешают');
});

test('над сеткой остаётся проём не меньше 200 px', () => {
  for (const courtHeight of [500, 550, 600, 750, 900]) {
    for (const netHeight of [0, 150, 280, 400, 1000]) {
      const s = normalizeSettings({ courtHeight, netHeight });
      assert.ok(s.courtHeight - s.netHeight >= 200,
        `высота ${s.courtHeight}, сетка ${s.netHeight}: проём ${s.courtHeight - s.netHeight}`);
    }
  }
});

test('normalizeSettings не меняет исходный объект', () => {
  const raw = { halfWidth: 1000, courtHeight: 2000, netHeight: 5000, speed: 3 };
  const copy = { ...raw };
  normalizeSettings(raw);
  assert.deepEqual(raw, copy, 'сырые значения остаются как есть');
});

// ==== Настройки в партии ====

test('партия создаётся с заданной шириной половины: полная ширина удвоена, сетка посередине', () => {
  const g = createGame(1, {}, { mode: 'vs-human', settings: { halfWidth: 500 } });
  const pp = g.params;
  assert.equal(pp.COURT_W, 1000, 'полная ширина равна удвоенной половине');
  assert.equal(pp.NET_W, P.NET_W, 'толщина сетки не изменилась');

  // Сетка посередине: оба игрока доходят до сетки и останавливаются у неё.
  const netLeft = (pp.COURT_W - pp.NET_W) / 2;
  const netRight = netLeft + pp.NET_W;
  g.phase = 'rally';
  Object.assign(g.ball, { x: pp.COURT_W / 2, y: 50, vx: 0, vy: 0 });
  for (let i = 0; i < 400; i++) {
    step(g, P.SUBSTEP, { left: false, right: true, jump: false },
      { left: true, right: false, jump: false });
  }
  assert.equal(g.players.left.x, netLeft - pp.HEAD_R, 'левый игрок останавливается у сетки');
  assert.equal(g.players.right.x, netRight + pp.HEAD_R, 'правый игрок останавливается у сетки');
  assert.ok(Math.abs(g.players.left.x - (pp.COURT_W - g.players.right.x)) < 1e-9,
    'границы зон зеркальны относительно центра площадки');
});

test('заданная высота площадки меняет только расстояние до потолка', () => {
  const base = createGame(1);
  const tall = createGame(1, {}, { settings: { courtHeight: 800 } });
  const pp = tall.params;

  assert.equal(pp.COURT_H, 800);
  assert.equal(pp.NET_H, base.params.NET_H, 'высота сетки не изменилась');
  assert.equal(pp.COURT_H - tall.ball.y, base.params.COURT_H - base.ball.y,
    'точка подвешивания подачи на той же высоте над полом');
  assert.equal(tall.ball.x, base.ball.x, 'точка подачи по x не сместилась');
  assert.equal(tall.players.left.y, 800, 'игроки стоят на новом полу');
});

test('заданная высота сетки: мяч пролетает над её верхним краем', () => {
  const g = createGame(1, {}, { mode: 'vs-human', settings: { netHeight: 200 } });
  const pp = g.params;
  assert.equal(pp.NET_H, 200, 'верхний край сетки на 200 px над полом');

  // Мяч летит горизонтально на высоте 400 px над полом — выше края сетки.
  g.phase = 'rally';
  Object.assign(g.ball, { x: pp.COURT_W / 2 - 100, y: pp.COURT_H - 400, vx: 300, vy: 0 });
  let t = 0;
  while (g.ball.x < pp.COURT_W / 2 + 50 && t < 5) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.ok(g.ball.x >= pp.COURT_W / 2 + 50, 'мяч перелетел сетку');
  assert.equal(g.ball.vx, 300, 'сетка не изменила скорость мяча');
});

test('настройки не меняют размеры фигур, скорости и правила', () => {
  const g = createGame(1, {}, {
    settings: { halfWidth: 600, courtHeight: 900, netHeight: 400, speed: 2 },
  });
  const untouched = ['NET_W', 'BODY_H', 'HEAD_R', 'BALL_R', 'GRAVITY', 'PLAYER_SPEED',
    'JUMP_SPEED', 'AI_SPEED', 'BALL_NORMAL_SPEED', 'COUNTER_MULT', 'HIT_ANGLE',
    'HIT_SPREAD', 'HOVER_GAP', 'WIN_SCORE', 'WIN_DIFF', 'MAX_TOUCHES', 'SUBSTEP'];
  for (const key of untouched) {
    assert.equal(g.params[key], P[key], `константа ${key} не изменилась`);
  }
});

test('настройки вне пределов приводятся к допустимым при создании партии', () => {
  const g = createGame(1, {}, {
    settings: { halfWidth: 1000, courtHeight: 2000, netHeight: 5000, speed: 3 },
  });
  assert.equal(g.params.COURT_W, 1200);
  assert.equal(g.params.COURT_H, 900);
  assert.equal(g.params.NET_H, 400);
  assert.equal(g.params.GAME_SPEED, 1, 'недопустимая скорость — 1');
  assert.ok(g.params.COURT_H - g.params.NET_H >= 200, 'над сеткой остался проём');
});

test('без настроек партия ведёт себя как раньше', () => {
  const overridden = createGame(1, { NET_H: 80 });
  assert.equal(overridden.params.NET_H, 80, 'переопределения констант работают');
  assert.deepEqual(overridden.params, { ...P, NET_H: 80 });

  assert.deepEqual(createGame().params, P, 'параметры по умолчанию — блок констант');
  assert.deepEqual(createGame(1, {}, { settings: {} }).params, P,
    'пустые настройки — значения по умолчанию');
});

// ==== Скорость игры ====

/** Смещения игрока и мяча за dt секунд реального времени на заданной скорости. */
function shiftsAtSpeed(speed, dt = 0.1) {
  const g = createGame(1, {}, { mode: 'vs-human', settings: { speed } });
  const pp = g.params;
  g.phase = 'rally';
  Object.assign(g.ball, { x: pp.COURT_W / 2 - 100, y: 100, vx: 200, vy: 0 });
  const playerX = g.players.left.x;
  const ballX = g.ball.x;
  step(g, dt, { left: false, right: true, jump: false }, IDLE);
  return { player: g.players.left.x - playerX, ball: g.ball.x - ballX };
}

test('скорость игры по умолчанию — 1', () => {
  assert.equal(createGame().params.GAME_SPEED, 1);
  assert.equal(createGame(1, {}, { settings: { speed: 1 } }).params.GAME_SPEED, 1);
});

test('на скорости 2 игроки и мяч проходят вдвое больше, чем на скорости 1', () => {
  const base = shiftsAtSpeed(1);
  const fast = shiftsAtSpeed(2);

  assert.ok(Math.abs(base.player - P.PLAYER_SPEED * 0.1) < 1e-6,
    'на скорости 1 игрок проходит PLAYER_SPEED × время');
  assert.ok(base.ball > 0, 'мяч сдвинулся');
  assert.ok(Math.abs(fast.player - 2 * base.player) < 1e-6,
    `игрок: ${fast.player.toFixed(3)} против ${(2 * base.player).toFixed(3)}`);
  assert.ok(Math.abs(fast.ball - 2 * base.ball) < 1e-6,
    `мяч: ${fast.ball.toFixed(3)} против ${(2 * base.ball).toFixed(3)}`);
});

test('на скорости 1,5 игроки и мяч проходят в полтора раза больше', () => {
  const base = shiftsAtSpeed(1);
  const fast = shiftsAtSpeed(1.5);

  assert.ok(Math.abs(fast.player - 1.5 * base.player) < 1e-6, 'игрок');
  assert.ok(Math.abs(fast.ball - 1.5 * base.ball) < 1e-6, 'мяч');
});

test('скорость игры не меняет размеры площадки и фигур', () => {
  const base = createGame(1, {}, { settings: { speed: 1 } }).params;
  const fast = createGame(1, {}, { settings: { speed: 2 } }).params;
  for (const key of ['COURT_W', 'COURT_H', 'NET_W', 'NET_H', 'BODY_H', 'HEAD_R', 'BALL_R']) {
    assert.equal(fast[key], base[key], `размер ${key} не изменился`);
  }
});

test('правила на ускоренной скорости те же: четвёртое касание — проигрыш очка', () => {
  const g = createGame(1, {}, { mode: 'vs-human', settings: { speed: 2 } });
  g.phase = 'rally';
  Object.assign(g.ball, {
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });

  let t = 0;
  while (g.phase === 'rally' && t < 60) {
    step(g, 0.05, IDLE, IDLE); // 0,05 с реального времени = 0,1 с партии
    t += 0.05;
  }
  assert.equal(g.score.right, 1, 'очко получает соперник');
  assert.equal(g.phase, 'serve', 'мяч подвешен для новой подачи');
  assert.equal(g.serveSide, 'left', 'подаёт проигравшая сторона');
});

test('правила на ускоренной скорости те же: мяч на полу — очко сопернику', () => {
  const g = createGame(1, {}, { mode: 'vs-human', settings: { speed: 2 } });
  g.phase = 'rally';
  Object.assign(g.ball, {
    x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0,
  });

  step(g, 0.05, IDLE, IDLE);
  assert.equal(g.score.left, 1, 'очко левому игроку');
  assert.equal(g.phase, 'serve');
  assert.equal(g.serveSide, 'right');
});

// ==== ИИ на крайних настройках ====

/** Углы пределов: половина, высота и сетка на минимуме и максимуме. */
const AI_CORNERS = [];
for (const halfWidth of [SETTINGS_LIMITS.halfWidth.min, SETTINGS_LIMITS.halfWidth.max]) {
  for (const courtHeight of [SETTINGS_LIMITS.courtHeight.min, SETTINGS_LIMITS.courtHeight.max]) {
    for (const netHeight of [SETTINGS_LIMITS.netHeight.min, maxNetHeight(courtHeight)]) {
      AI_CORNERS.push({ halfWidth, courtHeight, netHeight });
    }
  }
}

/** Границы зоны движения стороны side в партии с её параметрами. */
function zoneOf(side, params) {
  const netLeft = (params.COURT_W - params.NET_W) / 2;
  const netRight = netLeft + params.NET_W;
  return side === 'left'
    ? { minX: params.HEAD_R, maxX: netLeft - params.HEAD_R }
    : { minX: netRight + params.HEAD_R, maxX: params.COURT_W - params.HEAD_R };
}

/**
 * Партия на заданных настройках, в которой подаёт ИИ стороны side:
 * мяч падает на его половине (очко человеку), человек стоит у своей стены.
 */
function aiServeGame(side, settings) {
  const g = createGame(1, {}, {
    mode: 'vs-ai',
    humanSide: side === 'left' ? 'right' : 'left',
    settings,
  });
  const pp = g.params;
  g.phase = 'rally';
  Object.assign(g.ball, {
    x: side === 'left' ? pp.COURT_W / 4 : (pp.COURT_W * 3) / 4,
    y: pp.COURT_H - pp.BALL_R + 1,
    vx: 0,
    vy: 0,
  });
  step(g, P.SUBSTEP, IDLE, IDLE);
  const human = g.players[side === 'left' ? 'right' : 'left'];
  human.x = side === 'left' ? pp.COURT_W - pp.HEAD_R : pp.HEAD_R;
  return g;
}

test('ИИ на углах пределов: подача перелетает сетку и приносит очко', () => {
  for (const settings of AI_CORNERS) {
    for (const side of ['left', 'right']) {
      const label = `${JSON.stringify(settings)}, сторона ИИ ${side}`;
      const g = aiServeGame(side, settings);
      assert.equal(g.phase, 'serve', `подача у ИИ (${label})`);
      assert.equal(g.serveSide, side, `подаёт ИИ (${label})`);

      let steps = 0;
      while (g.phase === 'serve' && steps < 1200) {
        step(g, P.SUBSTEP, IDLE, IDLE);
        steps++;
      }
      assert.equal(g.phase, 'rally', `ИИ выполнил подачу (${label})`);

      let t = 0;
      while (g.phase === 'rally' && t < 30) {
        step(g, P.SUBSTEP, IDLE, IDLE);
        t += P.SUBSTEP;
      }
      assert.equal(g.score[side], 1,
        `мяч упал на половине человека (${label})`);
    }
  }
});

test('решения ИИ зеркальны на углах пределов', () => {
  for (const settings of AI_CORNERS) {
    const scenario = (side) => {
      const g = createGame(1, {}, {
        mode: 'vs-ai',
        humanSide: side === 'left' ? 'right' : 'left',
        settings,
      });
      const pp = g.params;
      g.phase = 'rally';
      const mirror = (x) => (side === 'left' ? pp.COURT_W - x : x);
      Object.assign(g.ball, {
        x: mirror(pp.COURT_W * 0.8),
        y: pp.COURT_H * 0.25,
        vx: side === 'left' ? -120 : 120,
        vy: 0,
      });
      g.players[side].x = mirror(pp.COURT_W * 0.85);
      return g;
    };

    const right = decideAiInput(scenario('right'), 'right');
    const left = decideAiInput(scenario('left'), 'left');
    const label = JSON.stringify(settings);
    assert.equal(left.jump, right.jump, `прыжок совпадает (${label})`);
    assert.equal(left.left, right.right, `движение влево зеркально вправо (${label})`);
    assert.equal(left.right, right.left, `движение вправо зеркально влево (${label})`);
  }
});

test('ИИ на углах пределов не выходит за свою половину', () => {
  for (const settings of AI_CORNERS) {
    for (const side of ['left', 'right']) {
      const g = createGame(1, {}, {
        mode: 'vs-ai',
        humanSide: side === 'left' ? 'right' : 'left',
        settings,
      });
      const pp = g.params;
      const zone = zoneOf(side, pp);
      const label = `${JSON.stringify(settings)}, сторона ИИ ${side}`;

      // Мяч по очереди падает у самой стены ИИ и у самой сетки.
      for (const ballX of [side === 'left' ? pp.BALL_R + 5 : pp.COURT_W - pp.BALL_R - 5,
        side === 'left' ? zone.maxX - 20 : zone.minX + 20]) {
        g.phase = 'rally';
        g.touches.left = 0;
        g.touches.right = 0;
        Object.assign(g.ball, { x: ballX, y: pp.COURT_H * 0.3, vx: 0, vy: 0 });
        for (let i = 0; i < 400 && g.phase === 'rally'; i++) {
          step(g, P.SUBSTEP, IDLE, IDLE);
          const x = g.players[side].x;
          assert.ok(x >= zone.minX - 1e-9 && x <= zone.maxX + 1e-9,
            `ИИ остаётся в своей зоне: x=${x.toFixed(1)} (${label})`);
        }
      }
    }
  }
});

