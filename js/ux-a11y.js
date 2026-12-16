/**
 * ux-a11y.js — camada de usabilidade mobile (iPhone) e acessibilidade.
 * Não contém lógica financeira: foco em modais/drawer, labels, alvos de
 * toque nomeados, lazy-load de SDKs pesados e fim do flash de login.
 */
(function () {
    'use strict';
    var VERSION = '20261216_mobile2';

    /* ---------- Lazy-load de scripts pesados (só sob demanda/idle) ---------- */
    var LAZY = {
        pluggy: { src: 'https://cdn.pluggy.ai/pluggy-connect/v2.7.0/pluggy-connect.js', integrity: 'sha384-EfJtVYPBw2vssrS8cou8sSUccnxm72OwXqa4V+b1injWH0avP4mtCJr2XM6Sb2/7', global: 'PluggyConnect' },
        chart: { src: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js', global: 'Chart' },
        sortable: { src: 'https://cdn.jsdelivr.net/npm/sortablejs@1.15.6/Sortable.min.js', global: 'Sortable' },
        advisor: { src: 'js/ai-advisor.js?v=' + VERSION },
        budgets: { src: 'js/budgets.js?v=' + VERSION },
        export: { src: 'js/reports-export.js?v=' + VERSION },
        quick: { src: 'js/quick-capture.js?v=' + VERSION }
    };
    var pending = {};
    function ensureLazy(name) {
        var def = LAZY[name];
        if (!def) return Promise.resolve(false);
        if (def.global && typeof window[def.global] !== 'undefined') return Promise.resolve(true);
        if (pending[name]) return pending[name];
        pending[name] = new Promise(function (resolve) {
            var s = document.createElement('script');
            s.src = def.src;
            s.defer = true;
            if (def.integrity) { s.integrity = def.integrity; s.crossOrigin = 'anonymous'; }
            s.onload = function () { resolve(true); };
            s.onerror = function () { delete pending[name]; resolve(false); };
            document.head.appendChild(s);
        });
        return pending[name];
    }
    window.ensureLazyScript = ensureLazy;

    function whenIdle(fn, timeout) {
        if ('requestIdleCallback' in window) requestIdleCallback(fn, { timeout: timeout || 3000 });
        else setTimeout(fn, 1200);
    }
    // Gráficos só depois que a tela principal já pintou; o restante no idle.
    window.addEventListener('load', function () {
        whenIdle(function () { ensureLazy('chart'); }, 2500);
        whenIdle(function () {
            ensureLazy('sortable'); ensureLazy('quick');
            ensureLazy('budgets'); ensureLazy('export');
        }, 6000);
    });
    // Consultor (módulo mais pesado fora do app.js) só ao abrir a view.
    document.addEventListener('click', function (ev) {
        var t = ev.target.closest && ev.target.closest('[id*="advisor"], [onclick*="advisor"]');
        if (t) ensureLazy('advisor').then(function () {
            if (typeof window.refreshAiAdvisorView === 'function') window.refreshAiAdvisorView();
        });
    }, true);

    /* ---------- Splash anti-flash: some quando auth ou app aparece ---------- */
    function hideSplash() {
        if (window.__bootSplashTimer) { clearTimeout(window.__bootSplashTimer); window.__bootSplashTimer = null; }
        var sp = document.getElementById('boot-splash');
        if (sp) { sp.classList.add('boot-splash-done'); setTimeout(function () { sp.remove(); }, 350); }
        document.documentElement.classList.remove('booting');
    }
    window.hideBootSplash = hideSplash;
    if (document.documentElement.classList.contains('no-session')) hideSplash();
    var splashWatch = setInterval(function () {
        var app = document.getElementById('app-screen');
        var auth = document.getElementById('auth-screen');
        var appVisible = app && !app.classList.contains('hidden');
        var authVisible = auth && !auth.classList.contains('hidden') &&
            !document.documentElement.classList.contains('booting');
        if (appVisible || authVisible) { clearInterval(splashWatch); hideSplash(); }
    }, 100);
    setTimeout(function () { clearInterval(splashWatch); hideSplash(); }, 8000);

    /* ---------- Labels, inputmode, autocomplete, nomes acessíveis ---------- */
    function enhanceForms(root) {
        (root || document).querySelectorAll('label:not([for])').forEach(function (label) {
            var field = label.parentElement && label.parentElement.querySelector('input[id], select[id], textarea[id]');
            if (field && !label.querySelector('input, select, textarea')) label.htmlFor = field.id;
        });
        (root || document).querySelectorAll('input, select, textarea').forEach(function (el) {
            var id = (el.id || '').toLowerCase();
            var type = (el.getAttribute('type') || '').toLowerCase();
            if (!el.getAttribute('autocomplete')) {
                if (type === 'email' || id.includes('email')) el.setAttribute('autocomplete', 'email');
                else if (type === 'password') el.setAttribute('autocomplete', id.includes('reg') || id.includes('new') ? 'new-password' : 'current-password');
                else if (type === 'tel' || id.includes('phone')) el.setAttribute('autocomplete', 'tel');
                else if (id.includes('name') || id.includes('nome')) el.setAttribute('autocomplete', 'name');
            }
            if (!el.getAttribute('inputmode')) {
                if (/amount|valor|value|price|saldo|balance|limite|limit/.test(id)) el.setAttribute('inputmode', 'decimal');
                else if (type === 'tel') el.setAttribute('inputmode', 'tel');
                else if (type === 'email') el.setAttribute('inputmode', 'email');
            }
            if (!el.getAttribute('aria-label') && !el.id) {
                var ph = el.getAttribute('placeholder');
                if (ph) el.setAttribute('aria-label', ph);
            }
        });
        (root || document).querySelectorAll('button:not([aria-label])').forEach(function (btn) {
            var text = (btn.textContent || '').trim();
            if (!text) {
                var title = btn.getAttribute('title');
                var icon = btn.querySelector('[data-lucide]');
                btn.setAttribute('aria-label', title || (icon ? icon.getAttribute('data-lucide').replace(/-/g, ' ') : 'Ação'));
            }
        });
    }

    /* ---------- Modais e drawer: foco, Esc, retorno de foco ---------- */
    var lastFocused = null;
    var openStack = [];
    function focusables(container) {
        return Array.prototype.slice.call(container.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter(function (el) { return el.offsetParent !== null || el === document.activeElement; });
    }
    function isVisible(el) {
        return el && !el.classList.contains('hidden') && el.offsetParent !== null;
    }
    function enhanceDialog(el) {
        if (!el.dataset.uxDialog) {
            el.dataset.uxDialog = '1';
            el.setAttribute('role', 'dialog');
            el.setAttribute('aria-modal', 'true');
            var title = el.querySelector('h1, h2, h3, h4');
            if (title) {
                if (!title.id) title.id = el.id + '-title';
                el.setAttribute('aria-labelledby', title.id);
            }
        }
    }
    function onDialogOpened(el) {
        enhanceDialog(el);
        if (openStack.indexOf(el) === -1) {
            if (!openStack.length) lastFocused = document.activeElement;
            openStack.push(el);
        }
        var items = focusables(el);
        var target = el.querySelector('input:not([type="hidden"]), select, textarea') || items[0];
        if (target && !el.contains(document.activeElement)) {
            setTimeout(function () { try { target.focus({ preventScroll: true }); } catch (_) {} }, 60);
        }
        document.body.classList.add('ux-modal-open');
    }
    function onDialogClosed(el) {
        var i = openStack.indexOf(el);
        if (i !== -1) openStack.splice(i, 1);
        if (!openStack.length) {
            document.body.classList.remove('ux-modal-open');
            if (lastFocused && document.contains(lastFocused)) {
                try { lastFocused.focus({ preventScroll: true }); } catch (_) {}
            }
            lastFocused = null;
        }
    }
    function closeTopDialog() {
        var el = openStack[openStack.length - 1];
        if (!el) return false;
        if (el.id === 'mobile-nav-drawer' && typeof window.closeMobileNavDrawer === 'function') {
            window.closeMobileNavDrawer();
        } else {
            var closer = el.querySelector('[onclick*="close" i], [onclick*="Close"], [aria-label*="Fechar" i]');
            if (closer) closer.click();
            else el.classList.add('hidden');
        }
        return true;
    }
    document.addEventListener('keydown', function (ev) {
        if (!openStack.length) return;
        if (ev.key === 'Escape') { ev.preventDefault(); closeTopDialog(); return; }
        if (ev.key !== 'Tab') return;
        var el = openStack[openStack.length - 1];
        var items = focusables(el);
        if (!items.length) return;
        var first = items[0], last = items[items.length - 1];
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    });

    function watchDialogs() {
        var selector = '[id$="-modal"], #mobile-nav-drawer';
        document.querySelectorAll(selector).forEach(enhanceDialog);
        var observer = new MutationObserver(function (mutations) {
            mutations.forEach(function (m) {
                var el = m.target;
                if (el.matches && el.matches(selector)) {
                    if (isVisible(el)) onDialogOpened(el); else onDialogClosed(el);
                }
            });
            enhanceForms(document);
        });
        observer.observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
    }

    /* Título mobile acompanha a view ativa (header enxuto no iPhone). */
    var MOBILE_TITLES = {
        dashboard: 'Início', payables: 'A Pagar', fixed: 'Gastos Fixos',
        planning: 'Planejamento', banks: 'Bancos', installments: 'Parceladas',
        advisor: 'Consultor IA', reports: 'Relatórios', settings: 'Configurações'
    };
    function syncMobileTitle() {
        var el = document.getElementById('mobile-page-title');
        if (!el) return;
        var active = document.querySelector('section[id^="view-"]:not(.hidden)');
        if (!active) return;
        var name = active.id.replace('view-', '');
        el.textContent = MOBILE_TITLES[name] || 'Início';
    }

    function init() {
        enhanceForms(document);
        syncMobileTitle();
        document.addEventListener('click', function () { setTimeout(syncMobileTitle, 60); }, true);
        watchDialogs();
        var menuBtn = document.getElementById('nav-mob-menu');
        if (menuBtn) {
            menuBtn.setAttribute('aria-haspopup', 'true');
            menuBtn.setAttribute('aria-controls', 'mobile-nav-drawer');
            menuBtn.setAttribute('aria-expanded', 'false');
            new MutationObserver(function () {
                var drawer = document.getElementById('mobile-nav-drawer');
                menuBtn.setAttribute('aria-expanded', String(isVisible(drawer)));
            }).observe(document.getElementById('mobile-nav-drawer'), { attributes: true, attributeFilter: ['class'] });
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
