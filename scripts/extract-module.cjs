/**
 * Extrai comandos de nível superior de js/app.js para um novo módulo usando AST (acorn).
 * Corte sempre por offsets exatos (node.start / node.end) — nunca por regex ou contagem de chaves.
 *
 * Uso:
 *   node scripts/extract-module.cjs --list [--from L --to L]
 *   node scripts/extract-module.cjs --out js/novo.js --names a,b,window.x,document.addEventListener:keydown [--apply]
 *
 * Sem --apply roda apenas o relatório (dry-run).
 * Nomes: FunctionDeclaration -> nome; VariableDeclaration -> qualquer id declarado;
 * ExpressionStatement -> "window.x" (atribuição) ou "objeto.addEventListener:evento".
 */
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'js', 'app.js');

function parseArgs(argv) {
    const o = { list: false, apply: false, loadBefore: false, names: [], out: '', from: 0, to: Infinity };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--list') o.list = true;
        else if (a === '--apply') o.apply = true;
        else if (a === '--load-before') o.loadBefore = true;
        else if (a === '--out') o.out = argv[++i];
        else if (a === '--from') o.from = Number(argv[++i]);
        else if (a === '--to') o.to = Number(argv[++i]);
        else if (a === '--names') o.names = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    }
    return o;
}

function memberName(node) {
    if (!node) return '';
    if (node.type === 'Identifier') return node.name;
    if (node.type === 'MemberExpression' && !node.computed) return `${memberName(node.object)}.${node.property.name}`;
    if (node.type === 'ThisExpression') return 'this';
    return '?';
}

function namesOf(node) {
    switch (node.type) {
        case 'FunctionDeclaration':
            return [node.id.name];
        case 'VariableDeclaration': {
            const out = [];
            for (const d of node.declarations) if (d.id.type === 'Identifier') out.push(d.id.name);
            return out;
        }
        case 'ExpressionStatement': {
            const e = node.expression;
            if (e.type === 'AssignmentExpression') return [memberName(e.left)];
            if (e.type === 'CallExpression' && e.callee.type === 'MemberExpression' &&
                !e.callee.computed && e.callee.property.name === 'addEventListener') {
                const ev = e.arguments[0] && e.arguments[0].type === 'Literal' ? e.arguments[0].value : '?';
                return [`${memberName(e.callee.object)}.addEventListener:${ev}`];
            }
            return [];
        }
        default:
            return [];
    }
}

/** Coleta nomes de Identifier referenciados (sobre-aproximação segura). */
function collectIdentifiers(node, set) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'Identifier') set.add(node.name);
    for (const key of Object.keys(node)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
        if (node.type === 'MemberExpression' && key === 'property' && !node.computed) continue;
        if (node.type === 'Property' && key === 'key' && !node.computed && !node.shorthand) continue;
        const v = node[key];
        if (Array.isArray(v)) v.forEach(c => collectIdentifiers(c, set));
        else if (v && typeof v.type === 'string') collectIdentifiers(v, set);
    }
}

/** Declarações de função/classe/arrow não executam no carregamento. */
function runsAtLoad(node) {
    // (corpos de funcoes aninhadas sao adiados: ver collectLoadTimeIds)
    if (node.type === 'FunctionDeclaration') return false;
    if (node.type === 'VariableDeclaration') {
        return node.declarations.some(d => d.init && !/Function/.test(d.init.type));
    }
    return true;
}

/** Identificadores que executam no carregamento: ignora corpos de funcoes aninhadas (callbacks adiados). */
function collectLoadTimeIds(node, set, calls) {
    if (!node || typeof node.type !== 'string') return;
    if (/Function/.test(node.type)) return;
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier') calls.add(node.callee.name);
    if (node.type === 'Identifier') set.add(node.name);
    for (const key of Object.keys(node)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
        if (node.type === 'MemberExpression' && key === 'property' && !node.computed) continue;
        if (node.type === 'Property' && key === 'key' && !node.computed && !node.shorthand) continue;
        const v = node[key];
        if (Array.isArray(v)) v.forEach(c => collectLoadTimeIds(c, set, calls));
        else if (v && typeof v.type === 'string') collectLoadTimeIds(v, set, calls);
    }
}

/** Chamadas (callee Identifier) feitas em qualquer ponto do corpo da funcao. */
function collectCallees(node, calls) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier') calls.add(node.callee.name);
    for (const key of Object.keys(node)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
        const v = node[key];
        if (Array.isArray(v)) v.forEach(c => collectCallees(c, calls));
        else if (v && typeof v.type === 'string') collectCallees(v, calls);
    }
}

function main() {
    const opts = parseArgs(process.argv);
    const code = fs.readFileSync(SRC, 'utf8');
    const comments = [];
    const ast = acorn.parse(code, {
        ecmaVersion: 'latest', sourceType: 'script', locations: true, ranges: true,
        onComment: comments
    });

    const lineOf = off => code.slice(0, off).split('\n').length;
    const items = ast.body.map(n => ({
        node: n, type: n.type, names: namesOf(n),
        start: n.start, end: n.end,
        l1: n.loc.start.line, l2: n.loc.end.line
    }));

    if (opts.list) {
        for (const it of items) {
            if (it.l1 < opts.from || it.l1 > opts.to) continue;
            console.log(`L${it.l1}-${it.l2}  ${it.type}  ${it.names.join('|') || '(sem nome)'}  [${it.start},${it.end}]`);
        }
        return;
    }

    if (!opts.out || opts.names.length === 0) {
        console.error('Informe --out e --names (ou use --list).');
        process.exit(2);
    }

    // Seleção por nome
    const wanted = new Set(opts.names);
    const found = new Set();
    const moved = [];
    for (const it of items) {
        if (it.names.some(n => wanted.has(n))) {
            moved.push(it);
            it.names.forEach(n => wanted.has(n) && found.add(n));
        }
    }
    const missing = opts.names.filter(n => !found.has(n));
    if (missing.length) {
        console.error('NOMES NÃO ENCONTRADOS COMO COMANDO DE NÍVEL SUPERIOR:', missing.join(', '));
        process.exit(1);
    }
    const movedSet = new Set(moved);

    // Comentários imediatamente acima (contíguos, sem outro código entre eles)
    function startWithComments(it) {
        let s = it.start;
        for (;;) {
            const c = comments
                .filter(c => c.end <= s && /^\s*$/.test(code.slice(c.end, s)) &&
                    code.slice(c.end, s).split('\n').length <= 2)
                .sort((a, b) => b.end - a.end)[0];
            if (!c) break;
            // não captura comentário que pertence a outro comando anterior na mesma linha
            const prev = items.find(o => o.end <= c.start && /^[ \t]*$/.test(code.slice(o.end, c.start)) && !code.slice(o.end, c.start).includes('\n'));
            if (prev) break;
            s = c.start;
        }
        return s;
    }

    const spans = moved.map(it => ({ it, s: startWithComments(it), e: it.end }));

    // ===== Relatório =====
    console.log('=== COMANDOS QUE SERÃO MOVIDOS ===');
    for (const { it } of spans) {
        console.log(`  L${it.l1}-${it.l2}  ${it.type}  ${it.names.join('|')}`);
    }

    // Nomes definidos pelos comandos movidos (inclui "window.x" -> x)
    const movedNames = new Set();
    for (const { it } of spans) {
        for (const n of it.names) {
            if (!n.includes(':') && n !== 'window.alert') movedNames.add(n.replace(/^window\./, ''));
        }
    }

    // Funções que ficam: mapa nome -> identificadores usados
    const stayFnRefs = new Map();
    for (const it of items) {
        if (movedSet.has(it) || it.type !== 'FunctionDeclaration') continue;
        const ids = new Set();
        collectIdentifiers(it.node, ids);
        const callees = new Set();
        collectCallees(it.node, callees);
        stayFnRefs.set(it.node.id.name, { ids, callees });
    }

    // Comandos que executam no carregamento (direção depende de --load-before)
    const risks = [];
    if (opts.loadBefore) {
        console.log('\n=== MODO --load-before: CHECANDO SE O NOVO MÓDULO EXECUTA ALGO NO LOAD QUE DEPENDA DO APP.JS ===');
        const stayNames = new Set();
        for (const it of items) {
            if (movedSet.has(it)) continue;
            for (const n of it.names) {
                if (!n.includes(':') && n !== 'window.alert') stayNames.add(n.replace(/^window\./, ''));
            }
        }
        const movedFnRefs = new Map();
        for (const { it } of spans) {
            if (it.type !== 'FunctionDeclaration') continue;
            const callees = new Set();
            collectCallees(it.node, callees);
            movedFnRefs.set(it.node.id.name, { callees });
        }
        for (const { it } of spans) {
            if (!runsAtLoad(it.node)) continue;
            const ids = new Set();
            const loadCalls = new Set();
            collectLoadTimeIds(it.node, ids, loadCalls);
            // Exclui o próprio LHS de window.x = x quando x também está sendo movido
            const direct = [...ids].filter(n => stayNames.has(n) && !movedNames.has(n));
            const seen = new Set();
            const chain = [];
            const visit = (fname, p) => {
                if (seen.has(fname) || !movedFnRefs.has(fname)) return;
                seen.add(fname);
                const { callees } = movedFnRefs.get(fname);
                const hit = [...callees].filter(n => stayNames.has(n) && !movedNames.has(n));
                if (hit.length) chain.push({ path: [...p, fname], hit });
                for (const r of callees) visit(r, [...p, fname]);
            };
            for (const n of loadCalls) visit(n, []);

            const label = `L${it.l1}-${it.l2} ${it.type} ${it.names.join('|') || ''}`.trim();
            if (direct.length || chain.length) {
                console.log(`  RISCO  ${label}`);
                if (direct.length) console.log(`         referência direta a app.js no load: ${direct.join(', ')}`);
                for (const c of chain) console.log(`         via ${c.path.join(' -> ')} usa de app.js: ${c.hit.join(', ')}`);
                risks.push(label);
            }
        }
    } else {
        console.log('\n=== COMANDOS QUE FICAM E EXECUTAM NO CARREGAMENTO ===');
        for (const it of items) {
            if (movedSet.has(it) || !runsAtLoad(it.node)) continue;
            const ids = new Set();
            const loadCalls = new Set();
            collectLoadTimeIds(it.node, ids, loadCalls);
            const direct = [...ids].filter(n => movedNames.has(n));

            // Alcance transitivo via funções que ficam
            const seen = new Set();
            const chain = [];
            const visit = (fname, path) => {
                if (seen.has(fname) || !stayFnRefs.has(fname)) return;
                seen.add(fname);
                const { callees } = stayFnRefs.get(fname);
                const hit = [...callees].filter(n => movedNames.has(n));
                if (hit.length) chain.push({ path: [...path, fname], hit });
                for (const r of callees) visit(r, [...path, fname]);
            };
            for (const n of loadCalls) visit(n, []);

            const label = `L${it.l1}-${it.l2} ${it.type} ${it.names.join('|') || ''}`.trim();
            if (direct.length || chain.length) {
                console.log(`  RISCO  ${label}`);
                if (direct.length) console.log(`         referência direta a movidos: ${direct.join(', ')}`);
                for (const c of chain) console.log(`         via ${c.path.join(' -> ')} usa movidos: ${c.hit.join(', ')}`);
                risks.push(label);
            }
        }
    }
    if (!risks.length) console.log('  (nenhum risco de hoisting/ordem de carga detectado)');

    if (risks.length) {
        console.log(`\nPARADO: ${risks.length} comando(s) de carregamento dependem de nomes movidos. Nada foi gravado.`);
        process.exit(3);
    }
    if (!opts.apply) {
        console.log('\nDry-run concluído (use --apply para gravar).');
        return;
    }

    // ===== Gravação: corte por offsets exatos, mesma ordem original =====
    const chunks = spans.map(({ s, e }) => code.slice(s, e));
    let rest = code;
    for (const { s, e } of [...spans].sort((a, b) => b.s - a.s)) {
        // remove também a quebra de linha final do trecho, se houver
        let end = e;
        if (rest[end] === '\r') end++;
        if (rest[end] === '\n') end++;
        rest = rest.slice(0, s) + rest.slice(end);
    }
    fs.writeFileSync(path.join(ROOT, opts.out), chunks.join('\n\n') + '\n', 'utf8');
    fs.writeFileSync(SRC, rest, 'utf8');
    console.log(`\nGravado ${opts.out} (${spans.length} comandos). app.js: ${rest.split('\n').length} linhas.`);
}

main();
