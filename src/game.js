// Чистая игровая логика (без зависимостей от DOM).
// Здесь будет механика вашей игры. Ниже — небольшой демо-пример
// (движущийся объект с отскоком от границ), который можно заменить.

export const GAME_WIDTH = 400;
export const GAME_HEIGHT = 400;

/** Создаёт начальное состояние демо-объекта. */
export function createState() {
  return {
    x: 40,
    y: 40,
    size: 24,
    vx: 160, // пикселей в секунду
    vy: 120,
  };
}

/** Обновляет состояние на один кадр (dt — время в секундах). */
export function update(state, dt) {
  state.x += state.vx * dt;
  state.y += state.vy * dt;

  // Отскок от границ поля.
  if (state.x < 0) {
    state.x = 0;
    state.vx = Math.abs(state.vx);
  }
  if (state.x + state.size > GAME_WIDTH) {
    state.x = GAME_WIDTH - state.size;
    state.vx = -Math.abs(state.vx);
  }
  if (state.y < 0) {
    state.y = 0;
    state.vy = Math.abs(state.vy);
  }
  if (state.y + state.size > GAME_HEIGHT) {
    state.y = GAME_HEIGHT - state.size;
    state.vy = -Math.abs(state.vy);
  }

  return state;
}
