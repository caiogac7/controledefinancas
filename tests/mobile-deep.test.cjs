const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('camada mobile profunda entra no build depois do style.css', () => {
  const build = read('scripts/build.cjs');
  assert.ok(build.includes("css', 'mobile.css'"));
  assert.ok(build.indexOf('customBodyLines') < build.indexOf('mobileCss\n'));
  const css = read('css/mobile.css');
  assert.ok(css.includes('@media (max-width: 767px)'));
  assert.ok(css.includes('@media (max-width: 360px)'));
});

test('dashboard mobile: saldo herói em largura total e número grande', () => {
  const html = read('index.html');
  assert.ok(html.includes('id="widget-kpi-balance" data-widget-label="Saldo Atual e Previsto" class="col-span-2'));
  assert.ok(html.includes('id="widget-kpi-paid" data-widget-label="Quitação do Mês" class="col-span-2'));
  const css = read('css/mobile.css');
  assert.ok(css.includes('#card-balance-current { font-size: 34px'));
});

test('header mobile enxuto com título da tela e mês tocável', () => {
  const html = read('index.html');
  assert.ok(html.includes('id="mobile-page-title"'));
  const ux = read('js/ux-a11y.js');
  assert.ok(ux.includes('syncMobileTitle'));
  assert.ok(ux.includes('MOBILE_TITLES'));
  const css = read('css/mobile.css');
  assert.ok(css.includes('#month-picker-wrapper button { min-width: 44px'));
  assert.ok(html.includes('Alternar tema'), 'tema continua acessível no drawer');
});

test('nav inferior: estado ativo em pílula e FAB como ação primária', () => {
  const css = read('css/mobile.css');
  assert.ok(css.includes('button[aria-current="page"]'));
  assert.ok(css.includes('button[aria-label="Novo Lançamento"]'));
  assert.ok(css.includes('min-height: 52px'));
});

test('listas, formulários e modal bottom sheet no mobile', () => {
  const css = read('css/mobile.css');
  assert.ok(css.includes('.pluggy-tx-row'));
  assert.ok(css.includes('min-height: 64px'));
  assert.ok(css.includes('.tx-filter-bar'));
  assert.ok(css.includes('min-height: 52px !important'));
  assert.ok(css.includes('[id$="-modal"] { align-items: flex-end'));
  assert.ok(css.includes('border-radius: 26px 26px 0 0'));
  assert.ok(css.includes('env(safe-area-inset-bottom'));
});

test('carrossel de cartões rola por toque no iOS sem corte visual', () => {
  const css = read('css/mobile.css');
  assert.ok(css.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'));
  assert.ok(css.includes('#dashboard-bank-balances {'));
  assert.ok(css.includes('overflow-x: auto !important'));
  assert.ok(css.includes('-webkit-overflow-scrolling: touch'));
  assert.ok(css.includes('touch-action: pan-x pan-y'));
  assert.ok(css.includes('flex: 0 0 min(84%, 320px) !important'));
  assert.ok(css.includes('min-width: 0 !important'));
});
