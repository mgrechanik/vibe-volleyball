import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createGame, step, decideAiInput, PARAMS,
  DEFAULT_SETTINGS, SETTINGS_LIMITS, normalizeSettings, maxNetHeight,
  LANGUAGES, DEFAULT_LANGUAGE, TEXTS, normalizeLanguage, translate, resultText,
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
  // Базовые тесты механики идут на скорости 1x; скорости игры проверяются
  // отдельно в разделе «Скорость игры». Человек — левый игрок, чтобы тесты
  // могли управлять им напрямую.
  const game = createGame(2026, { GAME_SPEED: 1 }, {
    mode: 'vs-ai',
    humanSide: 'left',
  });
  game.phase = 'rally';
  Object.assign(game.ball, overrides);
  return game;
}

/** Скорость мяча соответствует удару головой (обычный, встречный, сильный). */
function isHitSpeed(speed) {
  return [1, P.COUNTER_MULT, P.STRONG_HIT_MULT].some(
    (mult) => Math.abs(speed - P.BALL_NORMAL_SPEED * mult) < 1e-6,
  );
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
  const g = createGame(3, {}, { humanSide: 'left' });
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
  const g = createGame(2, {}, { humanSide: 'left' });
  // Игрок встаёт точно под мячом: со стартовой позиции (на 2 px ближе к
  // сетке, чем мяч) прыжок пришёлся бы затылком.
  g.players.left.x = g.ball.x;
  const jump = { left: false, right: false, jump: true };
  let steps = 0;

  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'удар головой запустил розыгрыш');
  assert.ok(steps < 200, 'подвешенный мяч достижим прыжком');
  // Мяч на подаче неподвижен, поэтому сильного удара нет: подача уходит
  // со средней скоростью (направление зависит от движения игрока).
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6,
    'скорость подачи равна средней');
});

test('прыжок подающего после очка выполняет подачу', () => {
  // Мяч упал на половине левого — подача остаётся у левого игрока.
  const g = rallyWithBall({ x: P.COURT_W / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.phase, 'serve', 'очко разыграно, мяч подвешен');

  // После сброса зажатая с момента очка клавиша игнорируется: сначала
  // отпускаем её, потом нажимаем снова.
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
  const g = createGame(7, { NET_H: 80, BALL_R: 20, HEAD_R: 24, WIN_SCORE: 3 },
    { humanSide: 'left' });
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
  const a = createGame(42, {}, { humanSide: 'left' });
  const b = createGame(42, {}, { humanSide: 'left' });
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
    const g = createGame(2026, { AI_SPEED: 0 }, { humanSide: 'left' });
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

// ==== Сброс после разыгранного очка ====

test('очко проиграно в прыжке: игроки встают на землю, счёт растёт на 1', () => {
  const g = rallyWithBall({ x: serveX('left'), y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  // Проигравший в прыжке под точкой подачи: без сброса его голова касалась
  // подвешенного мяча в том же кадре и розыгрыш начинался заново.
  g.players.left.x = serveX('left');
  g.players.left.y = P.COURT_H - 60;
  g.players.left.vy = -200;

  step(g, P.SUBSTEP, IDLE, IDLE);

  assert.deepEqual(g.score, { left: 0, right: 1 }, 'начислено ровно одно очко');
  assert.equal(g.phase, 'serve', 'розыгрыш не начался заново');
  assert.equal(g.players.left.y, P.COURT_H, 'проигравший стоит на земле');
  assert.equal(g.players.left.vy, 0, 'вертикальная скорость сброшена');
  assert.equal(g.players.right.y, P.COURT_H, 'второй игрок тоже на земле');
  assert.equal(g.ball.x, serveX('left'), 'мяч в точке подачи проигравшего');
  assert.equal(g.ball.y, hoverY(), 'мяч подвешен над головой');
});

test('очко на четвёртом касании в прыжке: игроки встают на землю', () => {
  const g = rallyWithoutAi({
    x: serveX('left'), y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });
  g.touches.left = 3;
  // Игрок в прыжке под точкой подачи: четвёртое касание проигрывает очко.
  g.players.left.x = serveX('left');
  g.players.left.y = P.COURT_H - 60;
  g.players.left.vy = -200;
  g.ball.y = g.players.left.y - P.BODY_H - P.HEAD_R - P.HEAD_R - P.BALL_R + 2;

  step(g, P.SUBSTEP, IDLE, IDLE);

  assert.deepEqual(g.score, { left: 0, right: 1 }, 'очко получает соперник');
  assert.equal(g.phase, 'serve', 'розыгрыш не начался заново');
  assert.equal(g.players.left.y, P.COURT_H, 'проигравший стоит на земле');
  assert.equal(g.players.left.vy, 0, 'вертикальная скорость сброшена');
});

test('нет мгновенной переподачи: без ввода второе очко не начисляется', () => {
  const g = rallyWithBall({ x: serveX('left'), y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  g.players.left.x = serveX('left');
  g.players.left.y = P.COURT_H - 60;
  g.players.left.vy = -200;

  // Целый кадр, а не один подшаг: раньше переподача случалась внутри кадра.
  step(g, 1 / 30, IDLE, IDLE);
  assert.deepEqual(g.score, { left: 0, right: 1 }, 'за кадр начислено одно очко');

  for (let i = 0; i < 240; i++) {
    step(g, 1 / 30, IDLE, IDLE);
  }
  assert.deepEqual(g.score, { left: 0, right: 1 }, 'без ввода второе очко не начислено');
  assert.equal(g.phase, 'serve', 'розыгрыш так и не начался');
});

test('зажатая клавиша прыжка после сброса не даёт прыжка', () => {
  const g = rallyWithBall({ x: serveX('left'), y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0 });
  const jump = { left: false, right: false, jump: true };

  // Очко начислено, клавиша прыжка зажата с этого момента.
  step(g, P.SUBSTEP, jump, IDLE);
  assert.equal(g.score.right, 1, 'очко начислено');

  for (let i = 0; i < 120; i++) {
    step(g, P.SUBSTEP, jump, IDLE);
  }
  assert.equal(g.players.left.y, P.COURT_H, 'игрок не прыгает, пока клавиша зажата');
  assert.equal(g.phase, 'serve', 'случайной подачи не произошло');

  // Клавишу отпустили и нажали снова — прыжок выполняется.
  step(g, P.SUBSTEP, IDLE, IDLE);
  step(g, P.SUBSTEP, jump, IDLE);
  assert.ok(g.players.left.y < P.COURT_H, 'после отпускания прыжок выполняется');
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
  const g = createGame(1, { JUMP_SPEED: 700, GAME_SPEED: 1 }, { humanSide: 'left' });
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
  const g = createGame(1, {}, { humanSide: 'left' }); // подача левого: мяч висит на чужой половине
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
  const game = createGame(2026, { GAME_SPEED: 1 }, { mode: 'vs-human' });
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
  const g = createGame(2, {}, { humanSide: 'left' });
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

// ==== Задняя часть головы и одно физическое касание ====

/** Подача левой стороны в режиме «человек против человека». */
function serveWithoutAi(overrides = {}) {
  return createGame(2026, { GAME_SPEED: 1, ...overrides }, { mode: 'vs-human' });
}

test('мяч точно над головой — переднее касание: подача уходит вверх, а не в стену', () => {
  const g = serveWithoutAi();
  g.players.left.x = g.ball.x; // игрок стоит точно под мячом
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'удар подачи запустил розыгрыш');
  assert.equal(g.ball.vx, 0, 'игрок стоит на месте — мяч уходит вертикально вверх');
  assert.ok(g.ball.vy < 0, 'мяч летит вверх');
});

test('мяч перед головой: подача уходит к сетке', () => {
  const g = serveWithoutAi();
  g.players.left.x = g.ball.x - 80; // со стороны стены: мяч окажется перед головой
  const run = { left: false, right: true, jump: true };

  let steps = 0;
  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, run, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'удар подачи запустил розыгрыш');
  assert.ok(g.ball.vx > 0, 'мяч уходит к сетке');
});

test('мяч отскочил от своей стены в затылок: обычный удар, очка нет', () => {
  // Мяч летит от своей стены в затылок быстрее, чем игрок уходит от него.
  const g = rallyWithoutAi({
    x: P.COURT_W / 4 - (P.HEAD_R + P.BALL_R) - 4,
    y: HEAD_Y,
    vx: 600,
    vy: 0,
  });
  const run = { left: false, right: true, jump: false };

  let steps = 0;
  while (g.touches.left === 0 && steps < 60) {
    step(g, P.SUBSTEP, run, IDLE);
    steps++;
  }
  assert.equal(g.touches.left, 1, 'касание затылка считается касанием');
  assert.deepEqual(g.score, { left: 0, right: 0 }, 'очко не начислено');
  assert.equal(g.phase, 'rally', 'розыгрыш продолжается');
  assert.ok(g.ball.vx > 0, 'мяч отбит по обычным правилам — к сетке');
  assert.ok(isHitSpeed(Math.hypot(g.ball.vx, g.ball.vy)), 'скорость обычного удара');
});

test('подача затылком: мяч уходит к своей стене с повышенной скоростью', () => {
  const g = serveWithoutAi();
  g.players.left.x = g.ball.x + 40; // со стороны сетки: мяч окажется за головой
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'удар затылком запускает розыгрыш');
  assert.ok(g.ball.vx < 0, 'мяч уходит к своей боковой стене');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED * P.BACK_SERVE_MULT) < 1e-6,
    'скорость удара затылком по неподвижному мячу');
  assert.equal(g.touches.left, 1, 'удар подачи — первое касание');
  assert.deepEqual(g.score, { left: 0, right: 0 }, 'очко не начислено');
});

test('подача затылком не проигрывает очко: мяч не летит через сетку', () => {
  const g = serveWithoutAi();
  g.players.left.x = g.ball.x + 40;
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.deepEqual(g.score, { left: 0, right: 0 }, 'в момент удара очко не начислено');

  let crossed = false;
  let t = 0;
  while (g.phase === 'rally' && t < 10) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    if (g.ball.x > P.COURT_W / 2) crossed = true;
    t += P.SUBSTEP;
  }
  assert.equal(crossed, false, 'мяч отскочил от стены и не перелетел сетку');
  assert.equal(g.score.right, 1, 'очко начислено только по касанию пола');
  assert.equal(g.phase, 'serve', 'розыгрыш окончен');
});

test('подача затылком при движении к сетке: мяч всё равно уходит к своей стене', () => {
  // При стандартной высоте подвешивания бегущий к сетке игрок не успевает
  // коснуться мяча затылком: голова уходит от мяча быстрее, чем поднимается
  // к нему. Поэтому направление проверяется на опущенной точке подачи.
  const g = serveWithoutAi({ HOVER_GAP: -40 });
  g.players.left.x = g.ball.x + 30;
  const run = { left: false, right: true, jump: true };

  let steps = 0;
  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, run, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'розыгрыш начался');
  assert.ok(g.ball.vx < 0, 'мяч уходит к своей стене, хотя игрок бежит к сетке');
});

test('голова догоняет мяч: одно физическое касание — одно событие', () => {
  // Мяч перед головой летит медленнее игрока: удар отправляет мяч к сетке,
  // голова его догоняет, и раньше в соседнем подшаге фиксировался второй удар.
  const g = rallyWithoutAi({
    x: P.COURT_W / 4 + (P.HEAD_R + P.BALL_R) + 4,
    y: HEAD_Y,
    vx: 100,
    vy: 0,
  });
  const run = { left: false, right: true, jump: false };

  let steps = 0;
  while (g.touches.left === 0 && steps < 60) {
    step(g, P.SUBSTEP, run, IDLE);
    steps++;
  }
  assert.equal(g.touches.left, 1, 'удар зафиксирован');
  const vx = g.ball.vx;

  for (let i = 0; i < 10; i++) {
    step(g, P.SUBSTEP, run, IDLE);
  }
  assert.equal(g.touches.left, 1, 'пока мяч не отделился, счётчик не растёт');
  assert.equal(g.ball.vx, vx, 'горизонтальная скорость повторным контактом не пересчитывается');
});

test('мяч отделился от головы и вернулся: это новое касание', () => {
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });

  let t = 0;
  while (g.phase === 'rally' && g.touches.left < 2 && t < 20) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    t += P.SUBSTEP;
  }
  assert.equal(g.touches.left, 2, 'второе касание после разделения фигур считается');
});

// ==== Сильный удар ====

/** Скорость мяча после сильного удара. */
const STRONG_SPEED = P.BALL_NORMAL_SPEED * P.STRONG_HIT_MULT;
/** Подъём, ниже которого удар на подъёме считается сильным. */
const STRONG_LIMIT = (P.STRONG_HEIGHT_FRACTION * P.JUMP_SPEED * P.JUMP_SPEED)
  / (2 * P.GRAVITY);

/**
 * Подача с разбегом, начатым через delay секунд после прыжка: игрок прыгает
 * на месте у стены и только потом бежит к мячу.
 */
function serveWithDelayedRun(delay) {
  const g = serveWithoutAi();
  g.players.left.x = ZONE_LEFT.minX;
  let i = 0;
  while (g.phase === 'serve' && i < 900) {
    step(g, P.SUBSTEP, {
      left: false,
      right: i * P.SUBSTEP >= delay,
      jump: i === 0,
    }, IDLE);
    i++;
  }
  return g;
}

test('подача сразу после прыжка по неподвижному мячу — обычный удар', () => {
  // Сильный удар бывает только по движущемуся мячу: подвешенный мяч
  // неподвижен, поэтому даже удар на подъёме сразу после прыжка — обычный.
  const g = serveWithoutAi();
  g.players.left.x = g.ball.x;
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.phase === 'serve' && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.phase, 'rally', 'розыгрыш начался');
  const p = g.players.left;
  assert.ok(p.vy < 0, 'касание на подъёме');
  assert.ok(P.COURT_H - p.y <= STRONG_LIMIT, 'игрок ниже порога сильного удара');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6,
    'мяч уходит со средней скоростью');
  assert.equal(g.ball.strong, false, 'флаг сильного удара не ставится');
});

test('подача на излёте — обычный удар', () => {
  const g = serveWithDelayedRun(P.JUMP_SPEED / P.GRAVITY); // разбег после вершины
  assert.equal(g.phase, 'rally', 'розыгрыш начался');
  assert.ok(g.players.left.vy > 0, 'контакт на излёте');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6, 'мяч уходит со средней скоростью');
});

test('подача высоко на подъёме — обычный удар', () => {
  const g = serveWithDelayedRun(0.1);
  assert.equal(g.phase, 'rally', 'розыгрыш начался');
  const p = g.players.left;
  assert.ok(p.vy < 0, 'контакт на подъёме');
  assert.ok(P.COURT_H - p.y > STRONG_LIMIT, 'игрок уже выше порога');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6, 'мяч уходит со средней скоростью');
});

test('удар в розыгрыше сразу после прыжка — сильный удар', () => {
  // Мяч поднимается медленнее головы: игрок догоняет его на подъёме.
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: HEAD_Y - 100, vx: 0, vy: -500,
  });
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.touches.left === 0 && steps < 60) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.touches.left, 1, 'удар зафиксирован');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - STRONG_SPEED) < 1e-6, 'мяч уходит с повышенной скоростью');
});

test('удар в розыгрыше с земли — обычный удар', () => {
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });

  step(g, P.SUBSTEP, IDLE, IDLE);
  assert.equal(g.touches.left, 1, 'удар зафиксирован');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6, 'мяч уходит со средней скоростью');
});

test('удар в вершине прыжка — обычный удар', () => {
  // Мяч встречается с головой у самой вершины прыжка.
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: 135, vx: 0, vy: -300,
  });
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.touches.left === 0 && steps < 200) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.touches.left, 1, 'удар зафиксирован');
  assert.ok(P.COURT_H - g.players.left.y > STRONG_LIMIT, 'игрок выше порога');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6, 'мяч уходит со средней скоростью');
});

test('скорость сильного удара не накапливается', () => {
  // Мяч уже летит с повышенной скоростью: сильный удар не умножает её.
  const angle = (25 * Math.PI) / 180;
  const g = rallyWithoutAi({
    x: P.COURT_W / 4 + 100,
    y: HEAD_Y - 70,
    vx: -STRONG_SPEED * Math.cos(angle),
    vy: -STRONG_SPEED * Math.sin(angle),
  });
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.touches.left === 0 && steps < 60) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.touches.left, 1, 'удар зафиксирован');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - STRONG_SPEED) < 1e-6,
    'исходящая скорость равна повышенной и не превосходит её');
});

test('своё касание не сбрасывает скорость сильного удара', () => {
  // Сильный удар на подъёме, затем мяч падает на того же игрока.
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: HEAD_Y - 100, vx: 0, vy: -500,
  });
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.touches.left === 0 && steps < 60) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.ball.strong, true, 'мяч летит с повышенной скоростью');

  steps = 0;
  while (g.touches.left < 2 && g.phase === 'rally' && steps < 600) {
    step(g, P.SUBSTEP, IDLE, IDLE);
    steps++;
  }
  assert.equal(g.touches.left, 2, 'сторона коснулась мяча повторно');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - STRONG_SPEED) < 1e-6,
    'повторное касание своей стороны сохраняет повышенную скорость');
});

test('касание соперника завершает действие сильного удара', () => {
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: HEAD_Y - 100, vx: 0, vy: -500,
  });
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.touches.left === 0 && steps < 60) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.ball.strong, true, 'мяч летит с повышенной скоростью');

  // Мяч приходит на половину соперника и падает на стоящего правого игрока.
  g.players.right.x = (P.COURT_W * 3) / 4;
  Object.assign(g.ball, {
    x: g.players.right.x, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
  });
  step(g, P.SUBSTEP, IDLE, IDLE);

  assert.equal(g.ball.strong, false, 'касание соперника сняло повышенную скорость');
  const speed = Math.hypot(g.ball.vx, g.ball.vy);
  assert.ok(Math.abs(speed - P.BALL_NORMAL_SPEED) < 1e-6,
    'скорость определяется ударом соперника');
});

test('конец очка обнуляет скорость сильного удара', () => {
  const g = rallyWithoutAi({
    x: P.COURT_W / 4, y: HEAD_Y - 100, vx: 0, vy: -500,
  });
  const jump = { left: false, right: false, jump: true };

  let steps = 0;
  while (g.touches.left === 0 && steps < 60) {
    step(g, P.SUBSTEP, jump, IDLE);
    steps++;
  }
  assert.equal(g.ball.strong, true, 'мяч летит с повышенной скоростью');

  // Мяч падает на пол половины соперника — очко разыграно.
  Object.assign(g.ball, {
    x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0,
  });
  step(g, P.SUBSTEP, IDLE, IDLE);

  assert.equal(g.phase, 'serve', 'очко разыграно');
  assert.equal(g.ball.strong, false, 'повышенная скорость снята');
  assert.equal(g.ball.vx, 0, 'мяч подвешен с нулевой скоростью');
  assert.equal(g.ball.vy, 0, 'мяч подвешен с нулевой скоростью');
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
    const beforeTouches = g.touches.left;
    step(g, P.SUBSTEP, IDLE, IDLE);
    if (g.touches.left > beforeTouches) touched = true;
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

test('настройки по умолчанию — сетка 350 px и скорость 1x', () => {
  const defaults = { halfWidth: 400, courtHeight: 600, netHeight: 350, speed: 1 };
  assert.deepEqual(DEFAULT_SETTINGS, defaults, 'значения по умолчанию');
  assert.equal(P.NET_H, 350, 'высота сетки в блоке констант — 350');
  assert.equal(P.GAME_SPEED, 1, 'скорость игры в блоке констант — 1');

  for (const raw of [undefined, null, {}, 'abc',
    { halfWidth: '', courtHeight: 'abc', netHeight: null, speed: 'x' }]) {
    assert.deepEqual(normalizeSettings(raw), defaults,
      `нечисловые значения дают значения по умолчанию (${JSON.stringify(raw)})`);
  }
});

test('createGame без настроек даёт сетку 350 и скорость 1x', () => {
  const g = createGame();
  assert.equal(g.params.NET_H, 350, 'сетка по умолчанию 350');
  assert.equal(g.params.GAME_SPEED, 1, 'скорость по умолчанию 1');

  const explicit280 = createGame(1, {}, { settings: { netHeight: 280, speed: 1.5 } });
  assert.equal(explicit280.params.NET_H, 280, 'явная сетка 280 сохраняется');
  assert.equal(explicit280.params.GAME_SPEED, 1.5, 'явная скорость 1,5 сохраняется');
});

test('пределы настроек: половина 300–600, высота 500–900, сетка 150–400', () => {
  assert.deepEqual(SETTINGS_LIMITS.halfWidth, { min: 300, max: 600 });
  assert.deepEqual(SETTINGS_LIMITS.courtHeight, { min: 500, max: 900 });
  assert.deepEqual(SETTINGS_LIMITS.netHeight, { min: 150, max: 400, gap: 200 });
  assert.deepEqual(SETTINGS_LIMITS.speeds, [1, 1.5, 2]);
});

test('значение выше предела заменяется ближайшим допустимым', () => {
  assert.deepEqual(normalizeSettings({ halfWidth: 1000, courtHeight: 2000 }),
    { halfWidth: 600, courtHeight: 900, netHeight: 350, speed: 1 });
});

test('значение ниже предела заменяется ближайшим допустимым', () => {
  assert.deepEqual(normalizeSettings({ halfWidth: 100, courtHeight: 200 }),
    { halfWidth: 300, courtHeight: 500, netHeight: 300, speed: 1 });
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
    assert.equal(normalizeSettings({ speed }).speed, 1,
      `скорость ${speed} недопустима — по умолчанию 1`);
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
    'JUMP_SPEED', 'AI_SPEED', 'BALL_NORMAL_SPEED', 'COUNTER_MULT', 'STRONG_HIT_MULT',
    'BACK_SERVE_MULT', 'STRONG_HEIGHT_FRACTION', 'CONTACT_GAP', 'HIT_ANGLE',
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

test('без настроек партия использует значения по умолчанию', () => {
  const overridden = createGame(1, { NET_H: 80 });
  assert.equal(overridden.params.NET_H, 80, 'переопределения констант работают');
  assert.deepEqual(overridden.params, { ...P, NET_H: 80 });

  const fresh = createGame();
  assert.deepEqual(fresh.params, P, 'параметры по умолчанию — блок констант');
  assert.equal(fresh.params.NET_H, 350, 'сетка 350 по умолчанию');
  assert.equal(fresh.params.GAME_SPEED, 1, 'скорость 1 по умолчанию');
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

/** Розыгрыш без ИИ на заданной скорости, мяч поставлен вручную. */
function rallyAtSpeed(speed, ballOverrides = {}) {
  const game = createGame(2026, {}, { mode: 'vs-human', settings: { speed } });
  game.phase = 'rally';
  Object.assign(game.ball, ballOverrides);
  return game;
}

/** Один шаг реального времени с временем мяча ровно SUBSTEP. */
function stepBallTime(game, speed) {
  return step(game, P.SUBSTEP / speed, IDLE, IDLE);
}

test('удар, встречный удар и пассивное касание одинаковы на 1,5x и 2x', () => {
  for (const speed of [1.5, 2]) {
    // Пассивное касание стоящего игрока — средняя скорость.
    const passive = rallyAtSpeed(speed, {
      x: P.COURT_W / 4,
      y: STAND_CONTACT_Y + 2,
      vx: 0,
      vy: 100,
    });
    stepBallTime(passive, speed);
    assert.ok(passive.ball.vy < 0, `мяч отскочил вверх (${speed}x)`);
    assert.ok(Math.abs(Math.hypot(passive.ball.vx, passive.ball.vy)
      - P.BALL_NORMAL_SPEED) < 1e-6,
    `пассивное касание даёт среднюю скорость (${speed}x)`);

    // Пассивное касание сбрасывает увеличенную скорость.
    const reset = rallyAtSpeed(speed, {
      x: P.COURT_W / 4,
      y: STAND_CONTACT_Y + 2,
      vx: 0,
      vy: P.BALL_NORMAL_SPEED * P.COUNTER_MULT,
    });
    stepBallTime(reset, speed);
    assert.ok(Math.abs(Math.hypot(reset.ball.vx, reset.ball.vy)
      - P.BALL_NORMAL_SPEED) < 1e-6,
    `пассивное касание сбрасывает увеличенную скорость (${speed}x)`);

    // Удар с движением к сетке отправляет мяч сопернику.
    const hit = rallyAtSpeed(speed, {
      x: P.COURT_W / 4,
      y: STAND_CONTACT_Y + 2,
      vx: 0,
      vy: 100,
    });
    step(hit, P.SUBSTEP / speed, { left: false, right: true, jump: false }, IDLE);
    assert.ok(hit.ball.vx > 0, `удар отправляет мяч к сетке (${speed}x)`);
    assert.ok(Math.abs(Math.hypot(hit.ball.vx, hit.ball.vy)
      - P.BALL_NORMAL_SPEED) < 1e-6,
    `обычный удар даёт среднюю скорость (${speed}x)`);

    // Встречный удар: игрок в прыжке движется навстречу падающему мячу.
    const counter = rallyAtSpeed(speed, {
      x: P.COURT_W / 4,
      y: P.COURT_H - 60 - P.BODY_H - 2 * P.HEAD_R - P.BALL_R + 2,
      vx: 0,
      vy: 100,
    });
    counter.players.left.y = P.COURT_H - 60;
    counter.players.left.vy = -600;
    stepBallTime(counter, speed);
    assert.ok(Math.abs(Math.hypot(counter.ball.vx, counter.ball.vy)
      - P.BALL_NORMAL_SPEED * P.COUNTER_MULT) < 1e-6,
    `встречный удар даёт увеличенную скорость (${speed}x)`);

    // Скорость встречного удара не накапливается от входящей.
    for (const incoming of [100, 800]) {
      const acc = rallyAtSpeed(speed, {
        x: P.COURT_W / 4,
        y: P.COURT_H - 60 - P.BODY_H - 2 * P.HEAD_R - P.BALL_R + 2,
        vx: 0,
        vy: incoming,
      });
      acc.players.left.y = P.COURT_H - 60;
      acc.players.left.vy = -600;
      stepBallTime(acc, speed);
      assert.ok(Math.abs(Math.hypot(acc.ball.vx, acc.ball.vy)
        - P.BALL_NORMAL_SPEED * P.COUNTER_MULT) < 1e-6,
      `встречный удар при входящей ${incoming} не накапливает скорость (${speed}x)`);
    }
  }
});

test('скорость игры по умолчанию — 1', () => {
  assert.equal(createGame().params.GAME_SPEED, 1);
  assert.equal(createGame(1, {}, { settings: {} }).params.GAME_SPEED, 1);
  assert.equal(createGame(1, {}, { settings: { speed: 1.5 } }).params.GAME_SPEED, 1.5);
  assert.equal(createGame(1, {}, { settings: { speed: 2 } }).params.GAME_SPEED, 2);
});

test('скорость ускоряет только мяч: игроки идут на 1x, мяч — в 1,5 и 2 раза', () => {
  const base = shiftsAtSpeed(1);
  const oneAndHalf = shiftsAtSpeed(1.5);
  const fast = shiftsAtSpeed(2);

  const playerShift = P.PLAYER_SPEED * 0.1;
  for (const [label, shift] of [['1x', base], ['1,5x', oneAndHalf], ['2x', fast]]) {
    assert.ok(Math.abs(shift.player - playerShift) < 1e-6,
      `на ${label} игрок проходит PLAYER_SPEED × время`);
  }
  assert.ok(base.ball > 0, 'мяч сдвинулся');
  for (const [label, shift, factor] of [['1,5x', oneAndHalf, 1.5], ['2x', fast, 2]]) {
    assert.ok(Math.abs(shift.ball - factor * base.ball) < 1e-6,
      `на ${label} мяч проходит в ${factor} раза больше`);
  }
});

test('прыжок одинаков по высоте и длительности на всех скоростях', () => {
  /** Прыжок левого игрока в фазе подачи: высота и число кадров до земли. */
  function jumpProfile(speed, hz = 60) {
    const g = createGame(1, {}, { mode: 'vs-human', settings: { speed } });
    g.players.left.x = ZONE_LEFT.minX; // вдали от подвешенного мяча
    const jump = { left: false, right: false, jump: true };
    step(g, 1 / hz, jump, IDLE);

    let maxHeight = P.COURT_H - g.players.left.y;
    let frames = 1;
    while (g.players.left.y < P.COURT_H && frames < 500) {
      step(g, 1 / hz, IDLE, IDLE);
      maxHeight = Math.max(maxHeight, P.COURT_H - g.players.left.y);
      frames++;
    }
    return { maxHeight, frames };
  }

  const base = jumpProfile(1);
  const expected = (P.JUMP_SPEED * P.JUMP_SPEED) / (2 * P.GRAVITY);
  for (const [label, speed] of [['1,5x', 1.5], ['2x', 2]]) {
    const profile = jumpProfile(speed);
    assert.ok(Math.abs(profile.maxHeight - base.maxHeight) < 3,
      `высота прыжка на ${label}: ${profile.maxHeight.toFixed(2)} против ${base.maxHeight.toFixed(2)}`);
    assert.equal(profile.frames, base.frames, `длительность прыжка на ${label}`);
  }
  assert.ok(Math.abs(base.maxHeight - expected) < 5,
    `высота прыжка ${base.maxHeight.toFixed(1)} px, ожидалось ${expected.toFixed(1)} px`);
});

test('форма траектории мяча сохраняется, а темп растёт вместе со скоростью', () => {
  /** Точки траектории через одинаковые интервалы времени мяча. */
  function trajectory(speed) {
    const g = createGame(1, {}, { mode: 'vs-human', settings: { speed } });
    g.phase = 'rally';
    Object.assign(g.ball, { x: 300, y: 150, vx: 100, vy: -200 });
    const points = [];
    for (let i = 0; i < 20; i++) {
      // Шаг реального времени выбран так, чтобы мяч прошёл SUBSTEP времени.
      step(g, P.SUBSTEP / speed, IDLE, IDLE);
      points.push({ x: g.ball.x, y: g.ball.y });
    }
    return points;
  }

  const slow = trajectory(1);
  for (const speed of [1.5, 2]) {
    const fast = trajectory(speed);
    for (let i = 0; i < slow.length; i++) {
      assert.ok(Math.abs(fast[i].x - slow[i].x) < 1e-9
        && Math.abs(fast[i].y - slow[i].y) < 1e-9,
      `точка ${i} на скорости ${speed}x совпадает с 1x в том же времени мяча`);
    }
  }
});

test('скорость игры не меняет размеры площадки и фигур', () => {
  const base = createGame(1, {}, { settings: { speed: 1 } }).params;
  for (const speed of [1.5, 2]) {
    const fast = createGame(1, {}, { settings: { speed } }).params;
    for (const key of ['COURT_W', 'COURT_H', 'NET_W', 'NET_H', 'BODY_H', 'HEAD_R', 'BALL_R']) {
      assert.equal(fast[key], base[key], `размер ${key} не изменился (${speed}x)`);
    }
  }
});

test('правила на ускоренной скорости те же: четвёртое касание — проигрыш очка', () => {
  for (const speed of [1.5, 2]) {
    const g = createGame(1, {}, { mode: 'vs-human', settings: { speed } });
    g.phase = 'rally';
    Object.assign(g.ball, {
      x: P.COURT_W / 4, y: STAND_CONTACT_Y + 2, vx: 0, vy: 100,
    });

    let t = 0;
    while (g.phase === 'rally' && t < 60) {
      // Шаг реального времени даёт мячу 0,1 с партии.
      step(g, 0.05, IDLE, IDLE);
      t += 0.05;
    }
    assert.equal(g.score.right, 1, `очко получает соперник (${speed}x)`);
    assert.equal(g.phase, 'serve', `мяч подвешен для новой подачи (${speed}x)`);
    assert.equal(g.serveSide, 'left', `подаёт проигравшая сторона (${speed}x)`);
  }
});

test('правила на ускоренной скорости те же: мяч на полу — очко сопернику', () => {
  for (const speed of [1.5, 2]) {
    const g = createGame(1, {}, { mode: 'vs-human', settings: { speed } });
    g.phase = 'rally';
    Object.assign(g.ball, {
      x: (P.COURT_W * 3) / 4, y: P.COURT_H - P.BALL_R + 1, vx: 0, vy: 0,
    });

    step(g, 0.05, IDLE, IDLE);
    assert.equal(g.score.left, 1, `очко левому игроку (${speed}x)`);
    assert.equal(g.phase, 'serve', `партия перешла к подаче (${speed}x)`);
    assert.equal(g.serveSide, 'right', `подаёт проигравший (${speed}x)`);
  }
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
  for (const speed of [1.5, 2]) {
    for (const hz of [30, 60]) {
      for (const corner of AI_CORNERS) {
        const settings = { ...corner, speed };
        for (const side of ['left', 'right']) {
          const label = `${JSON.stringify(settings)}, ${hz} Гц, сторона ИИ ${side}`;
          const g = aiServeGame(side, settings);
          assert.equal(g.phase, 'serve', `подача у ИИ (${label})`);
          assert.equal(g.serveSide, side, `подаёт ИИ (${label})`);

          let steps = 0;
          while (g.phase === 'serve' && steps < 1200) {
            step(g, 1 / hz, IDLE, IDLE);
            steps++;
          }
          assert.equal(g.phase, 'rally', `ИИ выполнил подачу (${label})`);
          const servedTowardOpponent = side === 'left' ? g.ball.vx > 0 : g.ball.vx < 0;
          assert.ok(servedTowardOpponent, `подача полетела к сопернику (${label})`);

          let t = 0;
          while (g.phase === 'rally' && t < 30) {
            step(g, 1 / hz, IDLE, IDLE);
            t += 1 / hz;
          }
          assert.equal(g.score[side], 1,
            `мяч упал на половине человека (${label})`);
        }
      }
    }
  }
});

test('решения ИИ зеркальны на углах пределов', () => {
  for (const speed of [1.5, 2]) {
    for (const corner of AI_CORNERS) {
      const settings = { ...corner, speed };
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
      const label = `${JSON.stringify(settings)}`;
      assert.equal(left.jump, right.jump, `прыжок совпадает (${label})`);
      assert.equal(left.left, right.right, `движение влево зеркально вправо (${label})`);
      assert.equal(left.right, right.left, `движение вправо зеркально влево (${label})`);
    }
  }
});

test('ИИ на углах пределов не выходит за свою половину', () => {
  for (const speed of [1.5, 2]) {
    for (const corner of AI_CORNERS) {
      const settings = { ...corner, speed };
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
            step(g, 1 / 60, IDLE, IDLE);
            const x = g.players[side].x;
            assert.ok(x >= zone.minX - 1e-9 && x <= zone.maxX + 1e-9,
              `ИИ остаётся в своей зоне: x=${x.toFixed(1)} (${label})`);
          }
        }
      }
    }
  }
});


// ==== ИИ при ускоренном мяче ====

test('подача ИИ с настройками по умолчанию работает на 30 и 60 Гц', () => {
  for (const speed of [1, 1.5, 2]) {
    for (const hz of [30, 60]) {
      for (const side of ['left', 'right']) {
        const label = `${speed}x, ${hz} Гц, сторона ИИ ${side}`;
        const settings = { ...DEFAULT_SETTINGS, speed };
        const g = aiServeGame(side, settings);

        let frames = 0;
        while (g.phase === 'serve' && frames < 1200) {
          step(g, 1 / hz, IDLE, IDLE);
          frames++;
        }
        assert.equal(g.phase, 'rally', `ИИ выполнил подачу (${label})`);
        const towardOpponent = side === 'left' ? g.ball.vx > 0 : g.ball.vx < 0;
        assert.ok(towardOpponent, `подача полетела к сопернику (${label})`);

        let t = 0;
        while (g.phase === 'rally' && t < 30) {
          step(g, 1 / hz, IDLE, IDLE);
          t += 1 / hz;
        }
        assert.equal(g.score[side], 1, `подача принесла очко (${label})`);
      }
    }
  }
});

test('ИИ прыгает под ускоренный мяч к вершине прыжка', () => {
  for (const speed of [1.5, 2]) {
    for (const hz of [30, 60]) {
      const label = `${speed}x, ${hz} Гц`;
      const g = createGame(1, {}, {
        mode: 'vs-ai',
        humanSide: 'left',
        settings: { speed },
      });
      const pp = g.params;
      g.phase = 'rally';

      // Мяч придёт на высоту удара в прыжке ровно через реальное время
      // timeToApex; время мяча при этом в `speed` раз больше.
      const timeToApex = pp.JUMP_SPEED / pp.GRAVITY;
      const apex = (pp.JUMP_SPEED * pp.JUMP_SPEED) / (2 * pp.GRAVITY);
      const jumpY = pp.COURT_H - pp.BODY_H - pp.HEAD_R - apex - pp.HEAD_R - pp.BALL_R;
      const tBall = timeToApex * speed;
      const startX = 200;
      const contactX = 630;
      const startY = 400;
      const vy = (jumpY - startY - 0.5 * pp.GRAVITY * tBall * tBall) / tBall;
      const vx = (contactX - startX) / tBall;
      Object.assign(g.ball, { x: startX, y: startY, vx, vy });
      g.players.left.x = 48;
      g.players.right.x = contactX;

      assert.equal(decideAiInput(g, 'right', 1 / hz).jump, true,
        `ИИ прыгает под ускоренный мяч (${label})`);

      let touched = false;
      let maxHead = 0;
      let frames = 0;
      while (g.phase === 'rally' && frames < Math.round(5 * hz) && !touched) {
        const before = g.touches.right;
        step(g, 1 / hz, IDLE, IDLE);
        maxHead = Math.max(maxHead, pp.COURT_H - g.players.right.y);
        if (g.touches.right > before) touched = true;
        frames++;
      }
      assert.ok(touched, `ИИ коснулся ускоренного мяча (${label})`);
      assert.ok(Math.abs(maxHead - apex) < 20,
        `голова у вершины прыжка: ${maxHead.toFixed(1)} px при ${apex.toFixed(1)} px (${label})`);
    }
  }
});

test('ИИ выбирает точку встречи с ускоренным мячом, а не текущую позицию', () => {
  for (const speed of [1.5, 2]) {
    const g = createGame(1, {}, {
      mode: 'vs-ai',
      humanSide: 'left',
      settings: { speed },
    });
    g.phase = 'rally';
    // Мяч уходит к правой стене и вернётся левее текущей позиции ИИ.
    Object.assign(g.ball, { x: 700, y: 150, vx: 300, vy: 0 });
    g.players.right.x = 700;

    const input = decideAiInput(g, 'right', 1 / 60);
    assert.equal(input.left, true,
      `ИИ идёт к предсказанной точке после отскока (${speed}x)`);
    assert.equal(input.right, false, `ИИ не идёт к текущему мячу (${speed}x)`);
  }
});

test('решения ИИ зеркальны на ускоренном мяче', () => {
  for (const speed of [1.5, 2]) {
    function scenario(side) {
      const g = createGame(1, {}, {
        mode: 'vs-ai',
        humanSide: side === 'left' ? 'right' : 'left',
        settings: { speed },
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
    assert.equal(left.jump, right.jump, `прыжок совпадает (${speed}x)`);
    assert.equal(left.left, right.right, `влево зеркально вправо (${speed}x)`);
    assert.equal(left.right, right.left, `вправо зеркально влево (${speed}x)`);
  }
});

test('удар ИИ по достижимому мячу на 1,5x и 2x отправляет мяч через сетку', () => {
  for (const speed of [1.5, 2]) {
    for (const hz of [30, 60]) {
      const label = `${speed}x, ${hz} Гц`;
      const g = createGame(1, {}, {
        mode: 'vs-ai',
        humanSide: 'left',
        settings: { speed },
      });
      const pp = g.params;
      g.phase = 'rally';
      Object.assign(g.ball, { x: 600, y: 120, vx: 0, vy: 0 });
      g.players.right.x = 600;
      g.players.left.x = 48;

      let touched = false;
      let frames = 0;
      while (g.phase === 'rally' && frames < Math.round(5 * hz) && !touched) {
        const before = g.touches.right;
        step(g, 1 / hz, IDLE, IDLE);
        if (g.touches.right > before) touched = true;
        frames++;
      }
      assert.ok(touched, `ИИ коснулся достижимого мяча (${label})`);
      assert.ok(g.touches.right === 1, `касание ИИ одно (${label})`);

      let crossed = false;
      let maxTouches = g.touches.right;
      let t = 0;
      while (g.phase === 'rally' && t < 10 && !crossed) {
        step(g, 1 / hz, IDLE, IDLE);
        maxTouches = Math.max(maxTouches, g.touches.right);
        t += 1 / hz;
        if (g.ball.x < pp.COURT_W / 2) crossed = true;
      }
      assert.ok(crossed, `после удара мяч перелетел сетку (${label})`);
      assert.equal(maxTouches, 1, `ИИ не жонглирует мяч (${label})`);
    }
  }
});

test('на подлёте к ускоренному мячу ИИ не мелькает при 30 и 60 Гц', () => {
  const scenarios = [
    { name: 'падение сверху', ball: { x: 600, y: 120, vx: 0, vy: 0 }, px: 600 },
    { name: 'полёт к сетке', ball: { x: 450, y: 150, vx: 100, vy: 0 }, px: 700 },
    { name: 'дуга', ball: { x: 350, y: 250, vx: 170, vy: -300 }, px: 650 },
    { name: 'отскок от стены', ball: { x: 700, y: 150, vx: 300, vy: 0 }, px: 750 },
  ];

  for (const speed of [1.5, 2]) {
    for (const hz of [30, 60]) {
      for (const scenario of scenarios) {
        const label = `${speed}x, ${hz} Гц, ${scenario.name}`;
        const g = createGame(1, {}, {
          mode: 'vs-ai',
          humanSide: 'left',
          settings: { speed },
        });
        g.phase = 'rally';
        Object.assign(g.ball, scenario.ball);
        g.players.right.x = scenario.px;

        let touched = false;
        let frames = 0;
        let prevFrameDir = 0;
        let adjacentFlips = 0;
        let lastNonZeroDir = 0;
        let directionChanges = 0;
        const dirs = [];

        while (g.phase === 'rally' && frames < Math.round(4 * hz) && !touched) {
          const input = decideAiInput(g, 'right', 1 / hz);
          const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
          dirs.push(dir === 0 ? '.' : dir > 0 ? 'R' : 'L');

          if (dir !== 0) {
            if (prevFrameDir !== 0 && dir === -prevFrameDir) adjacentFlips++;
            if (lastNonZeroDir !== 0 && dir !== lastNonZeroDir) directionChanges++;
            lastNonZeroDir = dir;
          }
          prevFrameDir = dir;

          const before = g.touches.right;
          step(g, 1 / hz, IDLE, IDLE);
          if (g.touches.right > before) touched = true;
          frames++;
        }

        const sequence = dirs.join('');
        assert.ok(touched, `ИИ дошёл до мяча (${label}): ${sequence}`);
        assert.equal(adjacentFlips, 0,
          `нет разворотов между соседними кадрами (${label}): ${sequence}`);
        assert.ok(directionChanges <= 1,
          `не больше одного перехода к разбегу (${label}): ${sequence}`);
      }
    }
  }
});

test('скорость игрока ИИ равна AI_SPEED на всех скоростях', () => {
  for (const speed of [1, 1.5, 2]) {
    const g = createGame(1, {}, {
      mode: 'vs-ai',
      humanSide: 'left',
      settings: { speed },
    });
    g.phase = 'rally';
    Object.assign(g.ball, { x: 200, y: 300, vx: 0, vy: 0 });
    g.players.right.x = 700;

    const dt = 1 / 60;
    const startX = g.players.right.x;
    step(g, dt, IDLE, IDLE);
    const shift = startX - g.players.right.x;
    assert.ok(Math.abs(shift - P.AI_SPEED * dt) < 1e-9,
      `ИИ прошёл AI_SPEED × dt за кадр (${speed}x): ${shift.toFixed(3)}`);
  }
});

// ==== Язык интерфейса ====

test('поддерживаются русский и английский языки', () => {
  assert.deepEqual([...LANGUAGES], ['ru', 'en']);
});

test('язык по умолчанию — русский', () => {
  assert.equal(DEFAULT_LANGUAGE, 'ru');
  assert.ok(LANGUAGES.includes(DEFAULT_LANGUAGE), 'язык по умолчанию поддерживается');
});

test('в словаре есть все тексты на обоих языках', () => {
  const keys = Object.keys(TEXTS);
  assert.ok(keys.length > 0, 'словарь не пуст');
  for (const key of keys) {
    for (const lang of LANGUAGES) {
      const text = TEXTS[key][lang];
      assert.equal(typeof text, 'string', `текст ${key} (${lang}) — строка`);
      assert.ok(text.trim() !== '', `текст ${key} (${lang}) не пустой`);
    }
    assert.deepEqual(
      Object.keys(TEXTS[key]).sort(), [...LANGUAGES].sort(),
      `у ключа ${key} есть переводы на все языки`,
    );
  }
});

test('словарь заморожен', () => {
  assert.ok(Object.isFrozen(TEXTS));
  assert.ok(Object.isFrozen(TEXTS.title));
});

test('normalizeLanguage: поддерживаемый язык сохраняется', () => {
  assert.equal(normalizeLanguage('ru'), 'ru');
  assert.equal(normalizeLanguage('en'), 'en');
});

test('normalizeLanguage: неизвестное значение даёт русский', () => {
  for (const raw of [undefined, null, '', 'EN', 'de', 42, {}, []]) {
    assert.equal(normalizeLanguage(raw), 'ru', `значение ${JSON.stringify(raw)}`);
  }
});

test('translate: текст на выбранном языке', () => {
  assert.equal(translate('ru', 'title'), 'Волейбол');
  assert.equal(translate('en', 'title'), 'Volleyball');
  assert.equal(translate('ru', 'startButton'), 'Начать партию');
  assert.equal(translate('en', 'startButton'), 'Start match');
});

test('translate: неизвестный язык даёт русский текст', () => {
  for (const lang of [undefined, null, '', 'de', 42]) {
    assert.equal(translate(lang, 'title'), 'Волейбол', `язык ${JSON.stringify(lang)}`);
  }
});

test('translate: неизвестный ключ возвращает сам ключ', () => {
  assert.equal(translate('ru', 'no-such-key'), 'no-such-key');
  assert.equal(translate('en', 'no-such-key'), 'no-such-key');
});

test('translate: каждый ключ словаря переводится на оба языка', () => {
  for (const key of Object.keys(TEXTS)) {
    for (const lang of LANGUAGES) {
      assert.equal(translate(lang, key), TEXTS[key][lang], `ключ ${key} (${lang})`);
    }
  }
});

test('resultText: итог партии на русском', () => {
  assert.equal(
    resultText('ru', 'left', { left: 11, right: 7 }),
    'Победил левый игрок. Счёт 11 : 7.',
  );
  assert.equal(
    resultText('ru', 'right', { left: 9, right: 11 }),
    'Победил правый игрок. Счёт 9 : 11.',
  );
});

test('resultText: итог партии на английском', () => {
  assert.equal(
    resultText('en', 'left', { left: 11, right: 7 }),
    'Left player won. Score 11 : 7.',
  );
  assert.equal(
    resultText('en', 'right', { left: 9, right: 11 }),
    'Right player won. Score 9 : 11.',
  );
});

test('resultText: счёт подставляется из аргумента', () => {
  const score = { left: 13, right: 11 };
  assert.ok(resultText('ru', 'left', score).includes('13 : 11'));
  assert.ok(resultText('en', 'left', score).includes('13 : 11'));
  // Счёт не меняется от языка и не берётся из состояния партии.
  assert.deepEqual(score, { left: 13, right: 11 });
});

test('resultText: неизвестный язык даёт русский текст', () => {
  assert.equal(
    resultText('de', 'left', { left: 11, right: 7 }),
    'Победил левый игрок. Счёт 11 : 7.',
  );
});
