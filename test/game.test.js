import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createGame, step, decideAiInput, PARAMS } from '../src/game.js';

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
