// Сборка игры в один автономный HTML-файл (без сервера и зависимостей).
// Запуск: npm run build — результат по умолчанию build/index.html.
// Стили из styles.css встраиваются в <style>, ES-модули src/game.js и
// src/main.js — в один классический <script> (IIFE, строгий режим).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ENTRY_HTML = 'index.html';
const STYLES_FILE = 'styles.css';
const GAME_FILE = 'src/game.js';
const MAIN_FILE = 'src/main.js';

/** Каталог результата: по умолчанию build/, можно переопределить --out <dir>. */
function parseOutDir(argv) {
  const index = argv.indexOf('--out');
  if (index === -1) return resolve(ROOT, 'build');
  const value = argv[index + 1];
  if (!value) throw new Error('Не указан каталог после --out');
  return resolve(ROOT, value);
}

/** Имена переменных и функций, объявленных на верхнем уровне модуля. */
function topLevelNames(source) {
  const names = new Set();
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(
      /^(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/,
    );
    if (match) names.add(match[1]);
  }
  return names;
}

/**
 * Склеивает src/game.js и src/main.js в один текст скрипта.
 * Поддерживает только текущую схему: game.js без импортов, экспортирует
 * объявления, main.js импортирует их из ./game.js. Нарушение схемы —
 * ошибка сборки, чтобы не получить молча сломанный файл.
 */
function bundleScripts(gameSource, mainSource) {
  const importRe = /^import\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/game\.js['"];?[ \t]*\r?\n?/m;
  const exportRe = /^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm;

  const importMatch = mainSource.match(importRe);
  if (!importMatch) {
    throw new Error(`В ${MAIN_FILE} не найден ожидаемый импорт из ./game.js`);
  }

  const exportedNames = new Set(
    [...gameSource.matchAll(
      /^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm,
    )].map((match) => match[1]),
  );

  for (const part of importMatch[1].split(',')) {
    const item = part.trim();
    if (!item) continue;
    const match = item.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
    if (!match) throw new Error(`Не разобрано имя импорта: "${item}"`);
    if (!exportedNames.has(match[1])) {
      throw new Error(`Импорт "${match[1]}" отсутствует в экспортах ${GAME_FILE}`);
    }
  }

  const gameBody = gameSource.replace(exportRe, '').trimEnd();
  const mainBody = mainSource.replace(importMatch[0], '').trimStart();

  for (const [file, body] of [[GAME_FILE, gameBody], [MAIN_FILE, mainBody]]) {
    if (/^\s*(?:import|export)\b/m.test(body)) {
      throw new Error(`В ${file} остались неподдерживаемые import/export`);
    }
  }

  // После склейки оба модуля живут в одной области видимости — верхнеуровневые
  // объявления не должны совпадать.
  const collisions = [...topLevelNames(gameBody)].filter((name) => topLevelNames(mainBody).has(name));
  if (collisions.length > 0) {
    throw new Error(`Совпадают имена верхнего уровня: ${collisions.join(', ')}`);
  }

  // Закрывающий тег внутри строки не должен оборвать встроенный <script>.
  return [
    '(function () {',
    "  'use strict';",
    '',
    gameBody,
    '',
    mainBody,
    '})();',
  ].join('\n').replace(/<\/script/gi, '<\\/script');
}

/** Встраивает стили и скрипты в разметку, проверяя, что внешних ссылок не осталось. */
function inlineAssets(html, css, bundle) {
  const linkRe = /<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi;
  let styleCount = 0;
  html = html.replace(linkRe, (tag) => {
    const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (href !== './styles.css' && href !== STYLES_FILE) return tag;
    styleCount += 1;
    const safeCss = css.trimEnd().replace(/<\/style/gi, '<\\/style');
    return `<style>\n${safeCss}\n</style>`;
  });
  if (styleCount !== 1) {
    throw new Error(`Ожидался один <link rel="stylesheet" href="./${STYLES_FILE}">, найдено: ${styleCount}`);
  }

  const scriptRe = /<script\b[^>]*\bsrc=["']\.\/src\/main\.js["'][^>]*>\s*<\/script>/i;
  if (!scriptRe.test(html)) {
    throw new Error(`Не найден <script type="module" src="./${MAIN_FILE}"></script>`);
  }
  html = html.replace(scriptRe, `<script>\n${bundle}\n</script>`);

  if (/<script\b[^>]*\bsrc=/i.test(html)) throw new Error('В HTML остался внешний скрипт');
  if (/<link\b[^>]*\brel=["']stylesheet["']/i.test(html)) {
    throw new Error('В HTML осталась внешняя таблица стилей');
  }
  return html;
}

async function build() {
  const outDir = parseOutDir(process.argv.slice(2));
  const [html, css, gameSource, mainSource] = await Promise.all([
    readFile(join(ROOT, ENTRY_HTML), 'utf8'),
    readFile(join(ROOT, STYLES_FILE), 'utf8'),
    readFile(join(ROOT, GAME_FILE), 'utf8'),
    readFile(join(ROOT, MAIN_FILE), 'utf8'),
  ]);

  const bundle = bundleScripts(gameSource, mainSource);
  const result = inlineAssets(html, css, bundle);

  await mkdir(outDir, { recursive: true });
  const outFile = join(outDir, 'index.html');
  await writeFile(outFile, result, 'utf8');
  console.log(`Собрано: ${outFile} (${Buffer.byteLength(result, 'utf8')} байт)`);
}

try {
  await build();
} catch (error) {
  console.error(`Ошибка сборки: ${error.message}`);
  process.exitCode = 1;
}
