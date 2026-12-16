// Чистая игровая логика 2D-волейбола (без зависимостей от DOM).
// Все размеры и скорости собраны в одном блоке констант PARAMS ниже —
// «удачную комбинацию» подбирают, меняя только этот блок.
// Логика ссылается только на эти константы, без «магических чисел».

// ==== БЛОК КОНСТАНТ ====
// Геометрия площадки.
export const PARAMS = {
  COURT_W: 800,          // ширина площадки, px
  COURT_H: 600,          // высота площадки, px
  NET_W: 8,              // толщина сетки, px
  NET_H: 280,            // высота сетки от пола, px
  BODY_H: 140,           // высота тела игрока, px
  HEAD_R: 48,            // радиус головы игрока, px
  BALL_R: 36,            // радиус мяча, px

  // Динамика.
  GRAVITY: 1000,         // ускорение свободного падения, px/с²
  PLAYER_SPEED: 450,     // скорость движения игрока, px/с
  JUMP_SPEED: 607,       // начальная скорость прыжка, px/с (высота прыжка ~184 px)
  AI_SPEED: 410,         // скорость движения ИИ, px/с

  // Скорость мяча после удара головой.
  BALL_NORMAL_SPEED: 650, // средняя скорость мяча после удара, px/с
  COUNTER_MULT: 1.5,     // множитель скорости встречного удара

  // Направление мяча после удара головой.
  HIT_ANGLE: 60,         // угол возвышения удара, градусы
  HIT_SPREAD: 8,         // модуляция угла от точки касания, градусы

  // Подача.
  HOVER_GAP: 50,         // зазор между головой и подвешенным мячом, px

  // Правила счёта.
  WIN_SCORE: 11,         // очки для победы
  WIN_DIFF: 2,           // минимальная разница для победы
  MAX_TOUCHES: 4,        // касание, на котором сторона проигрывает очко

  // Параметры ИИ.
  AI_DEADZONE: 4,        // мёртвая зона по x, px (чтобы не дёргаться)
  AI_SERVE_TAKEOFF: 96,  // отступ точки отталкивания подачи от мяча, px
  AI_AIM_OFFSET: 30,     // отступ позиции ИИ от точки контакта, px
  AI_AIM_RANGE: 15,      // с какого расстояния до касания ИИ разбегается к сетке, px
  AI_JUMP_SLACK: 0.05,   // допуск по времени до контакта для прыжка, с

  // Скорость игры: множитель шага времени в step (1, 1.5 или 2).
  GAME_SPEED: 1,

  // Максимальный физический подшаг (защита от туннелирования), с.
  SUBSTEP: 1 / 120,
};

// ==== НАСТРОЙКИ ИГРЫ ====
// Значения по умолчанию — текущие размеры площадки и скорость 1x.
export const DEFAULT_SETTINGS = Object.freeze({
  halfWidth: 400,   // ширина половины, на которой ходит один игрок, px
  courtHeight: 600, // высота площадки, px
  netHeight: 280,   // высота сетки от пола, px
  speed: 1,         // скорость игры
});

export const SETTINGS_LIMITS = Object.freeze({
  halfWidth: Object.freeze({ min: 300, max: 600 }),
  courtHeight: Object.freeze({ min: 500, max: 900 }),
  // Верхний предел сетки — меньшее из «высота площадки минус проём для
  // мяча» и абсолютного потолка, который перелетает подача.
  netHeight: Object.freeze({ min: 150, max: 400, gap: 200 }),
  speeds: Object.freeze([1, 1.5, 2]),
});

/** Верхний предел высоты сетки при данной высоте площадки. */
export function maxNetHeight(courtHeight) {
  const { min, max, gap } = SETTINGS_LIMITS.netHeight;
  return Math.max(min, Math.min(courtHeight - gap, max));
}

/** Число из значения поля формы; нечисловое значение — по умолчанию. */
function toNumber(value, fallback) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

/** Целое число в пределах [min, max]. */
function clampInt(value, min, max) {
  return Math.min(Math.max(Math.round(value), min), max);
}

/**
 * Приводит настройки к допустимым значениям: округляет дробные, зажимает
 * в пределы, заменяет нечисловые значения на значения по умолчанию.
 * @param {object} [raw] — сырые значения (числа или строки из полей формы).
 * @returns {{halfWidth: number, courtHeight: number, netHeight: number, speed: number}}
 */
export function normalizeSettings(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  const { halfWidth, courtHeight, netHeight, speeds } = SETTINGS_LIMITS;
  const height = clampInt(
    toNumber(source.courtHeight, DEFAULT_SETTINGS.courtHeight),
    courtHeight.min,
    courtHeight.max,
  );
  const speed = toNumber(source.speed, DEFAULT_SETTINGS.speed);
  return {
    halfWidth: clampInt(
      toNumber(source.halfWidth, DEFAULT_SETTINGS.halfWidth),
      halfWidth.min,
      halfWidth.max,
    ),
    courtHeight: height,
    netHeight: clampInt(
      toNumber(source.netHeight, DEFAULT_SETTINGS.netHeight),
      netHeight.min,
      maxNetHeight(height),
    ),
    speed: speeds.includes(speed) ? speed : DEFAULT_SETTINGS.speed,
  };
}

/**
 * Создаёт состояние новой партии.
 * @param {number} seed — seed PRNG для воспроизводимости (зарезервировано
 *   на будущее; текущая логика полностью детерминирована без случайностей).
 * @param {object} [overrides] — переопределения констант для тестов/подбора.
 * @param {object} [options] — режим партии: `mode` ('vs-ai' | 'vs-human'),
 *   `humanSide` ('left' | 'right') — сторона, которой управляет человек,
 *   `settings` — настройки площадки и скорость игры (см. normalizeSettings).
 */
export function createGame(seed = 2026, overrides = {}, options = {}) {
  const params = { ...PARAMS, ...overrides };
  if (options.settings !== undefined && options.settings !== null) {
    // Настройки применяются последним слоем — поверх PARAMS и overrides.
    const settings = normalizeSettings(options.settings);
    params.COURT_W = settings.halfWidth * 2;
    params.COURT_H = settings.courtHeight;
    params.NET_H = settings.netHeight;
    params.GAME_SPEED = settings.speed;
  }
  const mode = options.mode ?? 'vs-ai';
  const humanSide = options.humanSide ?? 'left';
  const game = {
    phase: 'serve', // 'serve' | 'rally' | 'over'
    score: { left: 0, right: 0 },
    touches: { left: 0, right: 0 }, // касания сторон в текущем розыгрыше
    players: {
      left: { x: params.COURT_W / 4, y: params.COURT_H, vx: 0, vy: 0 },
      right: { x: (params.COURT_W * 3) / 4, y: params.COURT_H, vx: 0, vy: 0 },
    },
    ball: { x: 0, y: 0, vx: 0, vy: 0 },
    serveSide: 'left',
    winner: null,
    mode, // 'vs-ai' — против ИИ, 'vs-human' — оба игрока — люди
    humanSide, // сторона человека в режиме 'vs-ai'
    rngState: seed | 0,
    params,
  };
  placeServe(game);
  return game;
}

/** Сторона, которой в режиме «против ИИ» управляет компьютер. */
function aiSide(game) {
  return game.humanSide === 'left' ? 'right' : 'left';
}

/** Границы зоны движения игрока на его половине: от стены до сетки. */
function zoneBounds(side, params) {
  const { COURT_W, NET_W, HEAD_R } = params;
  const netLeft = (COURT_W - NET_W) / 2;
  const netRight = netLeft + NET_W;
  if (side === 'left') {
    // Слева — боковая стена, справа — сетка.
    return { minX: HEAD_R, maxX: netLeft - HEAD_R };
  }
  return { minX: netRight + HEAD_R, maxX: COURT_W - HEAD_R };
}

/** Точка подвешивания мяча: над центром зоны движения подающего. */
function hoverSpot(game) {
  const { COURT_H, BODY_H, HEAD_R, BALL_R, HOVER_GAP } = game.params;
  const bounds = zoneBounds(game.serveSide, game.params);
  const x = (bounds.minX + bounds.maxX) / 2;
  const headTop = COURT_H - BODY_H - 2 * HEAD_R;
  return { x, y: headTop - HOVER_GAP - BALL_R };
}

/**
 * Ставит мяч в точку подвешивания на стороне подающего. Автозапуска нет:
 * розыгрыш начнётся только тогда, когда подающий ударит по мячу головой.
 */
function placeServe(game) {
  const spot = hoverSpot(game);
  game.ball.x = spot.x;
  game.ball.y = spot.y;
  game.ball.vx = 0;
  game.ball.vy = 0;
  game.phase = 'serve';
}

/**
 * Двигает игрока по вводу в пределах его зоны, обрабатывает прыжок
 * и гравитацию. p.y — позиция стоп (COURT_H — на земле).
 */
function movePlayer(p, input, speed, dt, bounds, params) {
  const { GRAVITY, JUMP_SPEED, COURT_H } = params;

  let dir = 0;
  if (input.left) dir -= 1;
  if (input.right) dir += 1;
  p.vx = dir * speed;
  p.x += p.vx * dt;
  if (p.x < bounds.minX) p.x = bounds.minX;
  if (p.x > bounds.maxX) p.x = bounds.maxX;

  // Прыжок возможен только с земли.
  if (input.jump && p.y === COURT_H) {
    p.vy = -JUMP_SPEED;
  }

  // Гравитация в полёте.
  if (p.y < COURT_H || p.vy < 0) {
    p.vy += GRAVITY * dt;
    p.y += p.vy * dt;
    if (p.y >= COURT_H) {
      p.y = COURT_H;
      p.vy = 0;
    }
  }
}

/** Столкновение мяча с сеткой (окружность против прямоугольника). */
function collideNet(ball, params) {
  const { COURT_W, COURT_H, NET_W, NET_H, BALL_R } = params;
  const netLeft = (COURT_W - NET_W) / 2;
  const netRight = netLeft + NET_W;
  const netTop = COURT_H - NET_H;

  // Ближайшая к центру мяча точка прямоугольника сетки.
  const cx = Math.min(Math.max(ball.x, netLeft), netRight);
  const cy = Math.min(Math.max(ball.y, netTop), COURT_H);
  const dx = ball.x - cx;
  const dy = ball.y - cy;
  const distSq = dx * dx + dy * dy;
  if (distSq >= BALL_R * BALL_R) return; // нет касания

  let nx;
  let ny;
  if (distSq === 0) {
    // Центр внутри сетки: выталкиваем по горизонтали в ближайшую сторону.
    nx = ball.x < COURT_W / 2 ? -1 : 1;
    ny = 0;
  } else {
    const dist = Math.sqrt(distSq);
    nx = dx / dist;
    ny = dy / dist;
  }
  ball.x = cx + nx * BALL_R;
  ball.y = cy + ny * BALL_R;
  const dot = ball.vx * nx + ball.vy * ny;
  if (dot < 0) {
    ball.vx -= 2 * dot * nx;
    ball.vy -= 2 * dot * ny;
  }
}

/**
 * Столкновение мяча с головой игрока (круг против круга).
 * Возвращает 'hit', если удар изменил скорость мяча, 'touch' — если фигуры
 * соприкоснулись без нового удара, и null, если касания нет.
 */
function collideHead(ball, p, params) {
  const { BODY_H, HEAD_R, BALL_R, BALL_NORMAL_SPEED, COUNTER_MULT,
    HIT_ANGLE, HIT_SPREAD } = params;
  const hx = p.x;
  const hy = p.y - BODY_H - HEAD_R;
  const dx = ball.x - hx;
  const dy = ball.y - hy;
  const minDist = BALL_R + HEAD_R;
  const distSq = dx * dx + dy * dy;
  if (distSq === 0 || distSq >= minDist * minDist) return null; // нет касания

  const dist = Math.sqrt(distSq);
  const nx = dx / dist;
  const ny = dy / dist;

  // Выталкиваем мяч за пределы суммы радиусов — голова не проходит
  // сквозь мяч, в том числе сквозь подвешенный для подачи.
  ball.x = hx + nx * minDist;
  ball.y = hy + ny * minDist;

  // Встречный удар: игрок в момент касания движется против полёта мяча.
  const counter = p.vx * ball.vx + p.vy * ball.vy < 0;

  // Касание есть, но скорости уже расходятся — повторного удара нет.
  const rvx = ball.vx - p.vx;
  const rvy = ball.vy - p.vy;
  if (rvx * nx + rvy * ny >= 0) return 'touch';

  // Модуль скорости задаётся константами и не накапливается от удара
  // к удару: средняя скорость обычно, множитель — при встречном ударе.
  const speed = counter
    ? BALL_NORMAL_SPEED * COUNTER_MULT
    : BALL_NORMAL_SPEED;

  // Направление удара задаётся горизонтальным движением игрока.
  const dir = Math.sign(p.vx);
  if (dir === 0) {
    // Игрок стоит на месте — мяч уходит вертикально вверх.
    ball.vx = 0;
    ball.vy = -speed;
    return 'hit';
  }
  // Точка касания лишь слегка модулирует угол возвышения: удар по мячу
  // впереди себя — положе, по мячу позади себя — круче.
  const angle = (HIT_ANGLE - HIT_SPREAD * nx * dir) * (Math.PI / 180);
  ball.vx = Math.cos(angle) * speed * dir;
  ball.vy = -Math.sin(angle) * speed;
  return 'hit';
}

/**
 * Учитывает удар стороны: касание соперника обнуляет счётчик другой стороны,
 * а на MAX_TOUCHES-м касании очко получает соперник.
 * @returns {boolean} true — розыгрыш окончен (очко начислено).
 */
function registerTouch(game, side) {
  const other = side === 'left' ? 'right' : 'left';
  game.touches[side] += 1;
  game.touches[other] = 0;
  if (game.touches[side] < game.params.MAX_TOUCHES) return false;
  scorePoint(game, other);
  return true;
}

/** Начисляет очко стороне side: победа или новая подача у проигравшего. */
function scorePoint(game, side) {
  game.score[side] += 1;
  const { left, right } = game.score;
  const diff = Math.abs(left - right);
  const { WIN_SCORE, WIN_DIFF } = game.params;
  if ((left >= WIN_SCORE || right >= WIN_SCORE) && diff >= WIN_DIFF) {
    game.phase = 'over';
    game.winner = left > right ? 'left' : 'right';
  } else {
    // Подача переходит к проигравшему очко: мяч зависает в его точке
    // подачи и ждёт удара подающего без ограничения времени.
    game.serveSide = side === 'left' ? 'right' : 'left';
    placeServe(game);
  }
  // Новый розыгрыш — счётчики касаний обеих сторон с нуля.
  game.touches.left = 0;
  game.touches.right = 0;
}

/**
 * Время, через которое мяч окажется на высоте y (нисходящая ветвь).
 * null — мяч не поднимается до этой высоты.
 */
function timeToHeight(ball, y, params) {
  const { GRAVITY } = params;
  const disc = ball.vy * ball.vy + 2 * GRAVITY * (y - ball.y);
  if (disc < 0) return null;
  const t = (-ball.vy + Math.sqrt(disc)) / GRAVITY;
  return t >= 0 ? t : null;
}

/** Координата x с учётом зеркальных отскоков от боковых стен. */
function foldX(x, params) {
  const { COURT_W, BALL_R } = params;
  const min = BALL_R;
  const span = COURT_W - 2 * BALL_R;
  let rel = (x - min) % (2 * span);
  if (rel < 0) rel += 2 * span;
  return rel <= span ? min + rel : min + 2 * span - rel;
}

/**
 * Точка, где мяч окажется на высоте удара: x с учётом отскока от стены
 * и время до контакта. null — мяч не достанет до этой высоты.
 */
function predictContact(ball, y, params) {
  const t = timeToHeight(ball, y, params);
  if (t === null) return null;
  return { x: foldX(ball.x + ball.vx * t, params), t };
}

/**
 * Решение ИИ для игрока стороны side: чистая функция от состояния партии.
 * Возвращает снимок ввода { left, right, jump }.
 */
export function decideAiInput(game, side = 'right') {
  const { BODY_H, HEAD_R, BALL_R, GRAVITY, JUMP_SPEED, COURT_W, COURT_H,
    AI_SPEED, AI_DEADZONE, AI_SERVE_TAKEOFF, AI_AIM_OFFSET,
    AI_AIM_RANGE, AI_JUMP_SLACK, SUBSTEP } = game.params;
  const p = game.players[side];
  const ball = game.ball;
  const input = { left: false, right: false, jump: false };
  const bounds = zoneBounds(side, game.params);
  const homeX = (bounds.minX + bounds.maxX) / 2;
  // Направление «к сетке» по x: для левой стороны — вправо, для правой — влево.
  const toNet = side === 'left' ? 1 : -1;
  /** Команда движения к сетке. */
  function moveToNet() {
    if (toNet > 0) input.right = true;
    else input.left = true;
  }
  /** Точка x на своей половине. */
  function onOwnHalf(x) {
    return side === 'left' ? x <= COURT_W / 2 : x >= COURT_W / 2;
  }

  /** Команда движения к точке x (с «мёртвой зоной», чтобы не дёргаться). */
  function moveTo(x) {
    if (x - p.x > AI_DEADZONE) input.right = true;
    else if (p.x - x > AI_DEADZONE) input.left = true;
  }

  if (game.phase === 'serve') {
    if (game.serveSide === side) {
      // Своя подача: отталкиваемся дальше мяча от сетки и с разбегом к сетке
      // проносим голову мимо мяча — удар запускает розыгрыш.
      if (p.y < COURT_H) {
        // В воздухе — бежим к сетке, а не возвращаемся к точке отталкивания.
        moveToNet();
        return input;
      }
      const takeoff = toNet > 0
        ? Math.max(ball.x - AI_SERVE_TAKEOFF, bounds.minX)
        : Math.min(ball.x + AI_SERVE_TAKEOFF, bounds.maxX);
      if (Math.abs(p.x - takeoff) <= AI_DEADZONE) {
        moveToNet(); // разбег к сетке придаёт мячу направление к сопернику
        input.jump = true;
      } else {
        moveTo(takeoff);
      }
      return input;
    }
    // Чужая подача: ждём в центре своей половины, под мяч не прыгаем.
    moveTo(homeX);
    return input;
  }

  // Розыгрыш: идём к точке, где мяч окажется на высоте удара.
  const timeToApex = JUMP_SPEED / GRAVITY;
  const apex = (JUMP_SPEED * timeToApex) / 2;
  const gap = HEAD_R + BALL_R; // расстояние между центрами при касании
  const headY = p.y - BODY_H - HEAD_R;
  const jumpY = COURT_H - BODY_H - HEAD_R - apex - gap; // мяч над головой в вершине прыжка
  const standY = COURT_H - BODY_H - HEAD_R - gap; // мяч над головой стоящего игрока

  const jumpContact = predictContact(ball, jumpY, game.params);
  const standContact = predictContact(ball, standY, game.params);
  // Прыжок возможен, если мяч придёт на высоту удара не раньше, чем игрок
  // выйдет в вершину прыжка.
  const canJump = jumpContact !== null && jumpContact.t >= timeToApex - SUBSTEP;
  const contact = canJump ? jumpContact : standContact;

  // Точка, к которой идём: где мяч окажется на высоте удара. Если мяч уже
  // ниже зоны удара — идём к нему. Если мяч не придёт на половину ИИ —
  // ждём у центра своей половины.
  let pointX = null;
  if (contact !== null && onOwnHalf(contact.x)) pointX = contact.x;
  else if (contact === null && onOwnHalf(ball.x)) pointX = ball.x;

  // Прицел: мяч на расстоянии касания от головы — бьём с движением к сетке,
  // тогда удар отправит мяч на половину соперника.
  const dist = Math.hypot(ball.x - p.x, ball.y - headY);
  if (dist <= gap + AI_AIM_RANGE) {
    moveToNet();
  } else if (pointX === null) {
    moveTo(homeX);
  } else {
    // Встаём чуть дальше точки контакта от сетки: в момент касания игрок
    // бежит к сетке.
    moveTo(Math.min(Math.max(pointX - toNet * AI_AIM_OFFSET, bounds.minX),
      bounds.maxX));
  }

  // Прыжок — чтобы голова вышла в верхнюю точку к моменту контакта.
  const reach = AI_SPEED * timeToApex + gap;
  if (canJump && p.y === COURT_H && contact.t <= timeToApex + AI_JUMP_SLACK
    && Math.abs(p.x - contact.x) <= reach) {
    input.jump = true;
  }
  return input;
}

/** Один физический подшаг: игроки, мяч, коллизии, очки. */
function simulate(game, dt, inputs, speeds) {
  const { COURT_W, BALL_R, GRAVITY, COURT_H } = game.params;

  movePlayer(game.players.left, inputs.left, speeds.left, dt,
    zoneBounds('left', game.params), game.params);
  movePlayer(game.players.right, inputs.right, speeds.right, dt,
    zoneBounds('right', game.params), game.params);

  const ball = game.ball;
  const halfBefore = ball.x < COURT_W / 2 ? 'left' : 'right';
  ball.vy += GRAVITY * dt;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  // Стены и потолок: зеркальный отскок без потерь.
  if (ball.x - BALL_R < 0) {
    ball.x = BALL_R;
    ball.vx = Math.abs(ball.vx);
  }
  if (ball.x + BALL_R > COURT_W) {
    ball.x = COURT_W - BALL_R;
    ball.vx = -Math.abs(ball.vx);
  }
  if (ball.y - BALL_R < 0) {
    ball.y = BALL_R;
    ball.vy = Math.abs(ball.vy);
  }

  collideNet(ball, game.params);

  // Удар головой — касание стороны; на четвёртом касании очко уходит сопернику.
  if (collideHead(ball, game.players.left, game.params) === 'hit'
    && registerTouch(game, 'left')) return;
  if (collideHead(ball, game.players.right, game.params) === 'hit'
    && registerTouch(game, 'right')) return;

  // Мяч перелетел через сетку — счётчики касаний обеих сторон обнуляются.
  const halfAfter = ball.x < COURT_W / 2 ? 'left' : 'right';
  if (halfAfter !== halfBefore) {
    game.touches.left = 0;
    game.touches.right = 0;
  }

  // Пол: очко противоположной половине.
  if (ball.y + BALL_R >= COURT_H) {
    scorePoint(game, ball.x < COURT_W / 2 ? 'right' : 'left');
  }
}

/** Подшаг фазы подачи: игроки двигаются, мяч висит до удара подающего. */
function serveStep(game, dt, inputs, speeds) {
  movePlayer(game.players.left, inputs.left, speeds.left, dt,
    zoneBounds('left', game.params), game.params);
  movePlayer(game.players.right, inputs.right, speeds.right, dt,
    zoneBounds('right', game.params), game.params);

  // Автозапуска нет: розыгрыш начинается только касанием головы
  // подающего. Коллизия активна всегда — голова не проходит сквозь
  // подвешенный мяч, прыжок под него выполняет подачу.
  const server = game.serveSide === 'left' ? game.players.left : game.players.right;
  const contact = collideHead(game.ball, server, game.params);
  if (contact === null) return;
  game.phase = 'rally';
  // Удар подачи — первое касание подающей стороны.
  if (contact === 'hit') registerTouch(game, game.serveSide);
}

const IDLE_INPUT = { left: false, right: false, jump: false };

/**
 * Ввод обеих сторон: в режиме «человек против человека» — от людей,
 * в режиме «против ИИ» — ввод человека и решение ИИ для своей стороны.
 */
function resolveInputs(game, inputLeft, inputRight) {
  const left = inputLeft ?? IDLE_INPUT;
  const right = inputRight ?? IDLE_INPUT;
  if (game.mode === 'vs-human') return { left, right };
  const ai = decideAiInput(game, aiSide(game));
  return game.humanSide === 'left' ? { left, right: ai } : { left: ai, right };
}

/** Скорости движения сторон: у ИИ — AI_SPEED, у людей — PLAYER_SPEED. */
function resolveSpeeds(game) {
  const { PLAYER_SPEED, AI_SPEED } = game.params;
  if (game.mode === 'vs-human') {
    return { left: PLAYER_SPEED, right: PLAYER_SPEED };
  }
  return game.humanSide === 'left'
    ? { left: PLAYER_SPEED, right: AI_SPEED }
    : { left: AI_SPEED, right: PLAYER_SPEED };
}

/**
 * Продвигает партию на dt секунд (мутация и возврат состояния).
 * @param {object} game — состояние партии от createGame.
 * @param {number} dt — шаг времени, с.
 * @param {object} inputLeft — снимок клавиш левого игрока { left, right, jump }.
 * @param {object} inputRight — снимок клавиш правого игрока { left, right, jump }.
 */
export function step(game, dt, inputLeft, inputRight) {
  if (game.phase === 'over') return game; // счёт заморожен до новой партии
  const inputs = resolveInputs(game, inputLeft, inputRight);
  const speeds = resolveSpeeds(game);

  // Подшаги, чтобы мяч не пролетал сквозь сетку при больших dt.
  // Фаза может смениться внутри кадра (удар по подвешенному мячу,
  // очко) — следующий подшаг идёт по новой фазе.
  // Скорость игры равномерно ускоряет симуляцию: шаг времени умножается
  // на неё, а подшаг SUBSTEP остаётся прежним.
  let remaining = Math.max(dt, 0) * game.params.GAME_SPEED;
  while (remaining > 0 && game.phase !== 'over') {
    const chunk = Math.min(remaining, game.params.SUBSTEP);
    if (game.phase === 'serve') {
      serveStep(game, chunk, inputs, speeds);
    } else {
      simulate(game, chunk, inputs, speeds);
    }
    remaining -= chunk;
  }
  return game;
}
