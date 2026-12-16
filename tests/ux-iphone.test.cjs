const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('head nao carrega SDKs pesados (lazy sob demanda/idle)', () => {
  const html = read('index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(!head.includes('pluggy-connect'), 'Pluggy fora do head');
  assert.ok(!head.includes('chart.js'), 'Chart fora do head');
  assert.ok(!head.includes('sortablejs'), 'Sortable fora do head');
  assert.ok(!head.includes('js/icons.js'), 'icons.js morto fora do head');
  const ux = read('js/ux-a11y.js');
  assert.ok(ux.includes('ensureLazyScript'));
  assert.ok(read('js/app.js').includes("ensureLazyScript('pluggy')"));
});

test('bootstrap nao carrega consultor no boot', () => {
  const boot = read('js/bootstrap.js');
  assert.ok(!boot.includes('ai-advisor.js'));
  assert.ok(!boot.includes('reports-export.js'));
});

test('anti-flash de login e tema persistente', () => {
  const html = read('index.html');
  assert.ok(html.includes('boot-splash'));
  assert.ok(html.includes("localStorage.getItem('financas_theme')"));
  assert.ok(html.includes('-auth-token'));
  const app = read('js/app.js');
  assert.ok(!app.includes("localStorage.setItem('financas_theme', 'dark'); } catch"));
  assert.ok(app.includes("saved !== 'light'"));
});

test('css mobile: toque 44px, texto >=12px, input 16px, toast acima da nav', () => {
  const css = read('css/style.css');
  assert.ok(css.includes('min-height: 44px'));
  assert.ok(css.includes('font-size: 12px !important'));
  assert.ok(css.includes('font-size: 16px !important'));
  assert.ok(css.includes('calc(76px + env(safe-area-inset-bottom'));
  assert.ok(css.includes('prefers-reduced-motion'));
  assert.ok(css.includes(':focus-visible'));
});

test('modais com foco/Esc e toast aria-live', () => {
  const ux = read('js/ux-a11y.js');
  assert.ok(ux.includes("ev.key === 'Escape'"));
  assert.ok(ux.includes("setAttribute('role', 'dialog')"));
  assert.ok(ux.includes('aria-expanded'));
  assert.ok(ux.includes("el.setAttribute('inputmode', 'decimal')"));
  assert.ok(read('index.html').includes('aria-live="polite"'));
});

test('boot splash: identidade, spinner, texto e timeout de seguranca', () => {
  const html = read('index.html');
  assert.ok(html.includes('boot-brand'));
  assert.ok(html.includes('boot-spinner'));
  assert.ok(html.includes('Carregando seus dados...'));
  assert.ok(html.includes('__bootSplashTimer'));
  assert.ok(html.includes("'no-session'"));
  const css = read('css/style.css');
  assert.ok(css.includes('html.no-session #boot-splash { display: none !important; }'));
  assert.ok(css.includes('@keyframes boot-spin'));
  assert.ok(css.includes('.boot-progress'));
  const ux = read('js/ux-a11y.js');
  assert.ok(ux.includes("classList.contains('no-session')"));
  assert.ok(ux.includes('}, 8000);'));
});
