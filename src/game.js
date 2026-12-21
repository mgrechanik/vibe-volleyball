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
  NET_H: 350,            // высота сетки от пола, px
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
  STRONG_HIT_MULT: 1.2,  // множитель сильного удара (в воздухе на подъёме ниже порога)
  BACK_SERVE_MULT: 1.5,  // множитель удара затылком по неподвижному мячу
  STRONG_HEIGHT_FRACTION: 0.5, // порог сильного удара: доля высоты прыжка
  CONTACT_GAP: 1,        // зазор, при котором мяч считается отделившимся от головы, px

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

  // Скорость игры: множитель времени мяча (1, 1.5 или 2).
  // Игроки всегда двигаются и прыгают в реальном времени (скорость 1x).
  // Настройка скорости временно скрыта в интерфейсе, поэтому партия из UI
  // идёт со скоростью 1x.
  GAME_SPEED: 1,

  // Максимальный физический подшаг (защита от туннелирования), с.
  SUBSTEP: 1 / 120,
};

// ==== НАСТРОЙКИ ИГРЫ ====
// Значения по умолчанию — сетка 350 px и скорость игры 1x.
// Настройка скорости временно скрыта в интерфейсе, но логика по-прежнему
// поддерживает явные значения 1, 1.5 и 2; по умолчанию — 1.
export const DEFAULT_SETTINGS = Object.freeze({
  halfWidth: 400,   // ширина половины, на которой ходит один игрок, px
  courtHeight: 600, // высота площадки, px
  netHeight: 350,   // высота сетки от пола, px
  speed: 1,         // скорость игры (ускоряет только мяч)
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
      left: { x: params.COURT_W / 4, y: params.COURT_H, vx: 0, vy: 0, jumpLock: false },
      right: { x: (params.COURT_W * 3) / 4, y: params.COURT_H, vx: 0, vy: 0, jumpLock: false },
    },
    ball: {
      x: 0, y: 0, vx: 0, vy: 0,
      strong: false, // мяч летит с повышенной скоростью сильного удара
      strongSide: null, // сторона, выполнившая сильный удар
    },
    // Признак текущего контакта головы с мячом: пока мяч не отделился,
    // повторное пересечение не считается новым событием.
    headContact: { left: { active: false }, right: { active: false } },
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

  // Прыжок возможен только с земли. После сброса на землю зажатая клавиша
  // игнорируется, пока её не отпустят: иначе сброс превращался бы в случайную
  // подачу через доли секунды.
  if (p.jumpLock && !input.jump) p.jumpLock = false;
  if (input.jump && !p.jumpLock && p.y === COURT_H) {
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
 * Возвращает событие касания или null, если события нет:
 *  - { type: 'hit', back, strong } — удар изменил скорость мяча;
 *  - { type: 'touch', back, strong } — фигуры соприкоснулись без нового удара.
 * back — мяч коснулся задней части головы (обращённой к внешней стене);
 * strong — мяч движется, а игрок в момент касания в воздухе, на подъёме
 * и ниже порога высоты. На подаче мяч неподвижен, поэтому подача не бывает
 * сильной (кроме особого удара затылком по неподвижному мячу).
 * Пока мяч не отделился от головы (contact.active), повторное пересечение
 * только выталкивает мяч наружу и нового события не порождает.
 * На подаче (options.serve) удар задней частью головы отправляет мяч к своей
 * боковой стене с повышенной скоростью.
 */
function collideHead(ball, p, side, params, contact, options = {}) {
  const { BODY_H, HEAD_R, BALL_R, BALL_NORMAL_SPEED, COUNTER_MULT,
    STRONG_HIT_MULT, BACK_SERVE_MULT, STRONG_HEIGHT_FRACTION, CONTACT_GAP,
    HIT_ANGLE, HIT_SPREAD, GAME_SPEED, COURT_H, JUMP_SPEED, GRAVITY } = params;
  const hx = p.x;
  const hy = p.y - BODY_H - HEAD_R;
  const dx = ball.x - hx;
  const dy = ball.y - hy;
  const minDist = BALL_R + HEAD_R;
  const distSq = dx * dx + dy * dy;

  // Мяч отделился от головы: следующее касание будет новым событием.
  const apart = minDist + CONTACT_GAP;
  if (distSq === 0 || distSq >= apart * apart) {
    contact.active = false;
    return null;
  }
  if (distSq >= minDist * minDist) return null; // зазор есть, касания нет

  const dist = Math.sqrt(distSq);
  const nx = dx / dist;
  const ny = dy / dist;

  // Выталкиваем мяч за пределы суммы радиусов — голова не проходит
  // сквозь мяч, в том числе сквозь подвешенный для подачи.
  ball.x = hx + nx * minDist;
  ball.y = hy + ny * minDist;

  // Продолжение того же касания: нового события нет.
  if (contact.active) return null;
  contact.active = true;

  // Задняя часть головы — та, что обращена к внешней стене половины игрока.
  const toNet = side === 'left' ? 1 : -1;
  const back = nx * toNet < 0;

  // Сильный удар: мяч движется (в розыгрыше; подвешенный на подаче мяч
  // неподвижен и сильным не бьётся), игрок в воздухе, движется вверх и
  // поднялся не выше половины высоты прыжка.
  const moving = ball.vx !== 0 || ball.vy !== 0;
  const strong = moving && p.y < COURT_H && p.vy < 0
    && COURT_H - p.y
      <= (STRONG_HEIGHT_FRACTION * JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY);

  // Касание соперника снимает повышенную скорость сильного удара.
  if (ball.strong && ball.strongSide !== side) {
    ball.strong = false;
    ball.strongSide = null;
  }

  // Мяч живёт во времени мяча, а игрок — в реальном времени. Переводим
  // скорость игрока во время мяча, чтобы правила удара не зависели от
  // скорости игры.
  const playerVx = p.vx / GAME_SPEED;
  const playerVy = p.vy / GAME_SPEED;

  // Встречный удар: игрок в момент касания движется против полёта мяча.
  const counter = playerVx * ball.vx + playerVy * ball.vy < 0;

  // Касание есть, но скорости уже расходятся — повторного удара нет.
  const rvx = ball.vx - playerVx;
  const rvy = ball.vy - playerVy;
  if (rvx * nx + rvy * ny >= 0) return { type: 'touch', back, strong };

  // Модуль скорости задаётся константами и не накапливается от удара
  // к удару: выбирается один множитель, встречный удар важнее сильного.
  let mult = 1;
  if (counter) mult = COUNTER_MULT;
  else if (back && options.serve) mult = BACK_SERVE_MULT;
  else if (strong || ball.strong) mult = STRONG_HIT_MULT;
  const speed = BALL_NORMAL_SPEED * mult;

  // Повышенная скорость сильного удара держится до касания соперника.
  if (strong) {
    ball.strong = true;
    ball.strongSide = side;
  }

  // Направление удара задаётся горизонтальным движением игрока. Удар
  // затылком по неподвижному мячу всегда уходит к своей боковой стене.
  const dir = back && options.serve ? -toNet : Math.sign(p.vx);
  if (dir === 0) {
    // Игрок стоит на месте — мяч уходит вертикально вверх.
    ball.vx = 0;
    ball.vy = -speed;
    return { type: 'hit', back, strong };
  }
  // Точка касания лишь слегка модулирует угол возвышения: удар по мячу
  // впереди себя — положе, по мячу позади себя — круче.
  const angle = (HIT_ANGLE - HIT_SPREAD * nx * dir) * (Math.PI / 180);
  ball.vx = Math.cos(angle) * speed * dir;
  ball.vy = -Math.sin(angle) * speed;
  return { type: 'hit', back, strong };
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
  const { WIN_SCORE, WIN_DIFF, COURT_H } = game.params;
  if ((left >= WIN_SCORE || right >= WIN_SCORE) && diff >= WIN_DIFF) {
    game.phase = 'over';
    game.winner = left > right ? 'left' : 'right';
  } else {
    // Подача переходит к проигравшему очко: мяч зависает в его точке
    // подачи и ждёт удара подающего без ограничения времени.
    game.serveSide = side === 'left' ? 'right' : 'left';
    placeServe(game);
  }
  // Игроки встают на землю. Иначе проигравший, оставшийся в прыжке, коснётся
  // подвешенного мяча головой в том же кадре, розыгрыш начнётся заново, и
  // счёт уйдёт на несколько очков подряд без ввода игрока.
  for (const player of [game.players.left, game.players.right]) {
    player.y = COURT_H;
    player.vy = 0;
    // Зажатая с этого момента клавиша прыжка игнорируется до отпускания.
    player.jumpLock = true;
  }
  // Новый розыгрыш — счётчики касаний обеих сторон с нуля.
  game.touches.left = 0;
  game.touches.right = 0;
  // Повышенная скорость сильного удара и текущий контакт головы с мячом
  // действуют до конца очка.
  game.ball.strong = false;
  game.ball.strongSide = null;
  game.headContact.left.active = false;
  game.headContact.right.active = false;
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
 * dt — реальный шаг кадра, с (необязателен; без него порог — AI_DEADZONE).
 * Возвращает снимок ввода { left, right, jump }.
 */
export function decideAiInput(game, side = 'right', dt = 0) {
  const { BODY_H, HEAD_R, BALL_R, GRAVITY, JUMP_SPEED, COURT_W, COURT_H,
    AI_SPEED, AI_DEADZONE, AI_SERVE_TAKEOFF, AI_AIM_OFFSET,
    AI_AIM_RANGE, AI_JUMP_SLACK, SUBSTEP, GAME_SPEED } = game.params;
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

  // Порог остановки не меньше шага игрока за кадр: иначе на 30 Гц ИИ
  // перелетает цель и в следующем кадре разворачивается обратно (мелькает).
  const stopZone = Math.max(AI_DEADZONE, AI_SPEED * Math.max(dt, 0));

  /** Команда движения к точке x (с «мёртвой зоной», чтобы не дёргаться). */
  function moveTo(x, deadzone = stopZone) {
    if (x - p.x > deadzone) input.right = true;
    else if (p.x - x > deadzone) input.left = true;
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
      if (Math.abs(p.x - takeoff) <= stopZone) {
        moveToNet(); // разбег к сетке придаёт мячу направление к сопернику
        input.jump = true;
      } else {
        moveTo(takeoff, stopZone);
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

  // predictContact возвращает время мяча; переводим его в реальные секунды,
  // потому что прыжок и скорость игрока идут в реальном времени.
  const jumpContactRaw = predictContact(ball, jumpY, game.params);
  const standContactRaw = predictContact(ball, standY, game.params);
  const jumpContact = jumpContactRaw
    ? { x: jumpContactRaw.x, t: jumpContactRaw.t / GAME_SPEED }
    : null;
  const standContact = standContactRaw
    ? { x: standContactRaw.x, t: standContactRaw.t / GAME_SPEED }
    : null;
  // Прыжок возможен, если мяч придёт на высоту удара не раньше, чем игрок
  // выйдет в вершину прыжка.
  const canJump = jumpContact !== null
    && jumpContact.t >= timeToApex - SUBSTEP / GAME_SPEED;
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
  // На низкой частоте кадров мяч за кадр может пролететь больше AI_AIM_RANGE.
  // Проверяем и его положение в конце кадра, чтобы ИИ начал движение к
  // сетке до касания и не бил мяч вертикально стоя на месте.
  const frameBallT = Math.max(dt, 0) * GAME_SPEED;
  const nextBallX = ball.x + ball.vx * frameBallT;
  const nextBallY = ball.y + (ball.vy + GRAVITY * frameBallT) * frameBallT;
  const nextDist = Math.hypot(nextBallX - p.x, nextBallY - headY);
  if (dist <= gap + AI_AIM_RANGE || nextDist <= gap + AI_AIM_RANGE) {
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
function simulate(game, dtBall, inputs, speeds) {
  const { COURT_W, BALL_R, GRAVITY, COURT_H, GAME_SPEED } = game.params;
  const dtPlayer = dtBall / GAME_SPEED;

  movePlayer(game.players.left, inputs.left, speeds.left, dtPlayer,
    zoneBounds('left', game.params), game.params);
  movePlayer(game.players.right, inputs.right, speeds.right, dtPlayer,
    zoneBounds('right', game.params), game.params);

  const ball = game.ball;
  const halfBefore = ball.x < COURT_W / 2 ? 'left' : 'right';
  ball.vy += GRAVITY * dtBall;
  ball.x += ball.vx * dtBall;
  ball.y += ball.vy * dtBall;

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
  const leftHit = collideHead(ball, game.players.left, 'left', game.params,
    game.headContact.left);
  if (leftHit !== null && leftHit.type === 'hit' && registerTouch(game, 'left')) return;
  const rightHit = collideHead(ball, game.players.right, 'right', game.params,
    game.headContact.right);
  if (rightHit !== null && rightHit.type === 'hit' && registerTouch(game, 'right')) return;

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
function serveStep(game, dtPlayer, inputs, speeds) {
  movePlayer(game.players.left, inputs.left, speeds.left, dtPlayer,
    zoneBounds('left', game.params), game.params);
  movePlayer(game.players.right, inputs.right, speeds.right, dtPlayer,
    zoneBounds('right', game.params), game.params);

  // Автозапуска нет: розыгрыш начинается только касанием головы
  // подающего. Коллизия активна всегда — голова не проходит сквозь
  // подвешенный мяч, прыжок под него выполняет подачу.
  const side = game.serveSide;
  const contact = collideHead(game.ball, game.players[side], side, game.params,
    game.headContact[side], { serve: true });
  if (contact === null) return;
  game.phase = 'rally';
  // Удар подачи — первое касание подающей стороны.
  if (contact.type === 'hit') registerTouch(game, side);
}

const IDLE_INPUT = { left: false, right: false, jump: false };

/**
 * Ввод обеих сторон: в режиме «человек против человека» — от людей,
 * в режиме «против ИИ» — ввод человека и решение ИИ для своей стороны.
 * dt — реальный шаг кадра, с (нужен ИИ для устойчивого порога остановки).
 */
function resolveInputs(game, inputLeft, inputRight, dt = 0) {
  const left = inputLeft ?? IDLE_INPUT;
  const right = inputRight ?? IDLE_INPUT;
  if (game.mode === 'vs-human') return { left, right };
  const ai = aiSide(game);
  // У ИИ нет зажатых клавиш, поэтому блокировка прыжка после сброса к нему
  // не относится: иначе он мог бы бесконечно стоять в точке отталкивания,
  // подавая команду прыжка и не имея возможности её «отпустить».
  game.players[ai].jumpLock = false;
  const input = decideAiInput(game, ai, dt);
  return game.humanSide === 'left' ? { left, right: input } : { left: input, right };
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
  const realDt = Math.max(dt, 0);
  const inputs = resolveInputs(game, inputLeft, inputRight, realDt);
  const speeds = resolveSpeeds(game);

  // Подшаги, чтобы мяч не пролетал сквозь сетку при больших dt.
  // Фаза может смениться внутри кадра (удар по подвешенному мячу,
  // очко) — следующий подшаг идёт по новой фазе.
  // Скорость игры ускоряет только время мяча: шаг мяча умножается на неё и
  // режется подшагами SUBSTEP, а игроки в каждом подшаге получают реальное
  // время (кусок / GAME_SPEED). Поэтому игроки всегда на скорости 1x.
  const { GAME_SPEED, SUBSTEP } = game.params;
  let remaining = realDt * GAME_SPEED;
  while (remaining > 0 && game.phase !== 'over') {
    const chunk = Math.min(remaining, SUBSTEP);
    if (game.phase === 'serve') {
      serveStep(game, chunk / GAME_SPEED, inputs, speeds);
    } else {
      simulate(game, chunk, inputs, speeds);
    }
    remaining -= chunk;
  }
  return game;
}

// ==== ЯЗЫК ИНТЕРФЕЙСА ====
// Тексты страницы и окна «Новая игра» на двух языках. Словарь и функции —
// чистые, без DOM: разметка помечает тексты ключами (data-i18n), а
// src/main.js подставляет переводы и хранит выбранный язык в cookie.

/** Поддерживаемые языки интерфейса. */
export const LANGUAGES = Object.freeze(['ru', 'en']);

/** Язык по умолчанию — русский. */
export const DEFAULT_LANGUAGE = 'ru';

/** Тексты интерфейса: ключ → переводы на поддерживаемые языки. */
export const TEXTS = Object.freeze({
  title: Object.freeze({ ru: 'Волейбол', en: 'Volleyball' }),
  newGameButton: Object.freeze({ ru: 'Новая игра', en: 'New game' }),
  hint: Object.freeze({
    ru: 'Подача: встаньте сбоку от мяча и прыгните с разбегом к сетке — куда вы'
      + ' движетесь в момент касания, туда улетит мяч. Правый игрок: ← → и прыжок'
      + ' ↑ или Пробел. Левый игрок: A D и прыжок W. Больше трёх касаний подряд'
      + ' без передачи мяча сопернику — проигрыш очка. Партия до 11 очков с разницей'
      + ' минимум в 2.',
    en: 'Serve: stand beside the ball and jump with a run-up toward the net — the'
      + ' ball flies the way you are moving at the moment of contact. Right'
      + ' player: ← → and jump ↑ or Space. Left player: A D and jump W. More than'
      + ' three touches in a row without sending the ball to the opponent loses'
      + ' the point. Game to 11 points with a minimum lead of 2.',
  }),
  modalTitle: Object.freeze({ ru: 'Новая игра', en: 'New game' }),
  language: Object.freeze({ ru: 'Язык', en: 'Language' }),
  sideLegend: Object.freeze({ ru: 'За кого играю', en: 'I play as' }),
  sideLeft: Object.freeze({ ru: 'Левый игрок (зелёный)', en: 'Left player (green)' }),
  sideRight: Object.freeze({ ru: 'Правый игрок (розовый)', en: 'Right player (pink)' }),
  opponentLegend: Object.freeze({ ru: 'Противник', en: 'Opponent' }),
  opponentAi: Object.freeze({ ru: 'Компьютер', en: 'Computer' }),
  opponentHuman: Object.freeze({ ru: 'Человек', en: 'Human' }),
  settingsSummary: Object.freeze({ ru: 'Настройки игры', en: 'Game settings' }),
  halfWidthLabel: Object.freeze({
    ru: 'Ширина половины поля, px', en: 'Half court width, px',
  }),
  courtHeightLabel: Object.freeze({
    ru: 'Высота площадки, px', en: 'Court height, px',
  }),
  netHeightLabel: Object.freeze({ ru: 'Высота сетки, px', en: 'Net height, px' }),
  resetButton: Object.freeze({
    ru: 'Сбросить по умолчанию', en: 'Reset to defaults',
  }),
  startButton: Object.freeze({ ru: 'Начать партию', en: 'Start match' }),
});

/** Тексты итога партии: сторона-победитель и шаблон строки. */
const RESULT_TEXTS = Object.freeze({
  ru: Object.freeze({
    left: 'левый',
    right: 'правый',
    template: 'Победил {side} игрок. Счёт {left} : {right}.',
  }),
  en: Object.freeze({
    left: 'Left',
    right: 'Right',
    template: '{side} player won. Score {left} : {right}.',
  }),
});

/**
 * Приводит значение языка к поддерживаемому: неизвестное, пустое и
 * нестроковое значение — язык по умолчанию.
 * @param {unknown} raw — сырое значение (например, из cookie).
 * @returns {'ru' | 'en'}
 */
export function normalizeLanguage(raw) {
  return typeof raw === 'string' && LANGUAGES.includes(raw) ? raw : DEFAULT_LANGUAGE;
}

/**
 * Текст интерфейса по ключу на выбранном языке. Неизвестный язык даёт русский
 * текст, неизвестный ключ — сам ключ.
 * @param {unknown} lang — выбранный язык.
 * @param {string} key — ключ словаря TEXTS.
 * @returns {string}
 */
export function translate(lang, key) {
  const entry = TEXTS[key];
  if (entry === undefined) return String(key);
  return entry[normalizeLanguage(lang)];
}

/**
 * Строка итога завершённой партии на выбранном языке.
 * @param {unknown} lang — выбранный язык.
 * @param {'left' | 'right'} winner — сторона-победитель.
 * @param {{left: number, right: number}} score — итоговый счёт.
 * @returns {string}
 */
export function resultText(lang, winner, score) {
  const texts = RESULT_TEXTS[normalizeLanguage(lang)];
  const { left = 0, right = 0 } = score ?? {};
  return texts.template
    .replace('{side}', winner === 'left' ? texts.left : texts.right)
    .replace('{left}', String(left))
    .replace('{right}', String(right));
}
