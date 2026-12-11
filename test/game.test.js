import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createState, update, GAME_WIDTH, GAME_HEIGHT } from '../src/game.js';

test('createState возвращает корректное начальное состояние', () => {
  const s = createState();
  assert.ok(s.x >= 0 && s.x < GAME_WIDTH, 'x должен быть в пределах поля');
  assert.ok(s.y >= 0 && s.y < GAME_HEIGHT, 'y должен быть в пределах поля');
  assert.ok(s.size > 0, 'размер объекта положительный');
});

test('update двигает объект на velocity * dt', () => {
  const s = createState();
  s.vx = 100;
  s.vy = 0;

  const xBefore = s.x;
  update(s, 0.5);

  assert.equal(s.x, xBefore + 50);
});

test('update отскакивает от правой границы', () => {
  const s = createState();
  s.x = GAME_WIDTH - s.size; // вплотную к правому краю
  s.vx = 100;

  update(s, 1 / 60);

  assert.ok(s.vx < 0, 'скорость по x должна развернуться');
  assert.ok(s.x <= GAME_WIDTH - s.size, 'объект не должен выйти за поле');
});

test('update отскакивает от нижней границы', () => {
  const s = createState();
  s.y = GAME_HEIGHT - s.size; // вплотную к нижнему краю
  s.vy = 100;

  update(s, 1 / 60);

  assert.ok(s.vy < 0, 'скорость по y должна развернуться');
  assert.ok(s.y <= GAME_HEIGHT - s.size, 'объект не должен выйти за поле');
});
