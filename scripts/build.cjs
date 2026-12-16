const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PUBLIC_JS_DIR = path.join(PUBLIC_DIR, 'js');
const PUBLIC_CSS_DIR = path.join(PUBLIC_DIR, 'css');

function formatKB(bytes) {
    return `${(bytes / 1024).toFixed(1)} KB`;
}

function runBuild() {
    const startMs = Date.now();
    fs.rmSync(PUBLIC_DIR, { recursive: true, force: true });
    fs.mkdirSync(PUBLIC_JS_DIR, { recursive: true });
    fs.mkdirSync(PUBLIC_CSS_DIR, { recursive: true });

    // 1. Compilar Tailwind CSS (sem depender de CDN em produção)
    const twTmpPath = path.join(PUBLIC_CSS_DIR, '_tw.tmp.css');
    const tailwindCli = path.join(ROOT, 'node_modules', 'tailwindcss', 'lib', 'cli.js');
    execFileSync(
        process.execPath,
        [
            tailwindCli,
            '-i', path.join(ROOT, 'css', 'tailwind-input.css'),
            '-o', twTmpPath,
            '-c', path.join(ROOT, 'tailwind.config.cjs')
        ],
        { cwd: ROOT, stdio: 'inherit' }
    );

    const twCss = fs.readFileSync(twTmpPath, 'utf8');
    fs.unlinkSync(twTmpPath);

    // Preserva @import no topo e mantém a cascata: fontes -> Tailwind -> css/style.css
    const customCssRaw = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const importLines = [];
    const customBodyLines = [];
    for (const line of customCssRaw.split(/\r?\n/)) {
        if (/^\s*@import\s+url\(/i.test(line)) {
            importLines.push(line);
        } else {
            customBodyLines.push(line);
        }
    }

    const mobileCssPath = path.join(ROOT, 'css', 'mobile.css');
    const mobileCss = fs.existsSync(mobileCssPath) ? fs.readFileSync(mobileCssPath, 'utf8') : '';
    const combinedCss = [
        importLines.join('\n'),
        twCss,
        customBodyLines.join('\n'),
        mobileCss
    ].filter(Boolean).join('\n');

    const minCss = esbuild.transformSync(combinedCss, {
        loader: 'css',
        minify: true,
        charset: 'utf8'
    });
    const outCssPath = path.join(PUBLIC_CSS_DIR, 'style.css');
    fs.writeFileSync(outCssPath, minCss.code, 'utf8');

    // 2. Copiar arquivos estáticos da raiz para public/
    const staticAssets = ['index.html', 'manifest.json', 'favicon.ico', 'icon-192.png', 'icon-512.png'];
    for (const file of staticAssets) {
        const src = path.join(ROOT, file);
        if (fs.existsSync(src)) {
            fs.copyFileSync(src, path.join(PUBLIC_DIR, file));
        }
    }

    // 3. Minificar todos os módulos JS do front-end
    const jsEntries = [
        'js/app.js',
        'js/ui-dialogs-tour.js',
        'js/cashflow-overview.js',
        'js/ai-advisor.js',
        'js/budgets.js',
        'js/reports-export.js',
        'js/balance-projection.js',
        'js/quick-capture.js',
        'js/next-month-preview.js',
        'js/dashboard-layout.js',
        'js/bootstrap.js',
        'js/finance-core.js',
        'js/icons.js',
        'js/ux-a11y.js'
    ].filter(rel => fs.existsSync(path.join(ROOT, rel)));

    esbuild.buildSync({
        entryPoints: jsEntries.map(rel => path.join(ROOT, rel)),
        outdir: PUBLIC_JS_DIR,
        minify: true,
        target: 'es2020',
        charset: 'utf8',
        legalComments: 'none'
    });

    const summary = [];
    for (const rel of jsEntries) {
        const srcBytes = fs.statSync(path.join(ROOT, rel)).size;
        const outBytes = fs.statSync(path.join(PUBLIC_DIR, rel)).size;
        summary.push(`${path.basename(rel)}: ${formatKB(srcBytes)} -> ${formatKB(outBytes)}`);
    }
    const styleSrcBytes = Buffer.byteLength(customCssRaw, 'utf8');
    const styleOutBytes = fs.statSync(outCssPath).size;
    summary.push(`style.css (com Tailwind): ${formatKB(styleSrcBytes)} bruto custom -> ${formatKB(styleOutBytes)} minificado total`);

    console.log(`Build concluído em ${Date.now() - startMs} ms:\n  - ${summary.join('\n  - ')}`);
}

runBuild();
