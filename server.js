const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = 3000;
const BASE_DIR = __dirname;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

function resolveSafeFile(baseDir, pathname) {
    const safePath = path.normalize(path.join(baseDir, pathname));
    if (!safePath.startsWith(baseDir)) return null;
    try {
        const stats = fs.statSync(safePath);
        return stats.isFile() ? safePath : null;
    } catch {
        return null;
    }
}

const server = http.createServer((req, res) => {
    const parsedUrl = url.parse(req.url);
    let pathname = decodeURIComponent(parsedUrl.pathname || '/');

    if (pathname === '/') {
        pathname = '/index.html';
    }

    // Serve preferencialmente da pasta compilada public/ (Tailwind + JS minificados), com fallback para a raiz
    const filePath = resolveSafeFile(PUBLIC_DIR, pathname) || resolveSafeFile(BASE_DIR, pathname);
    if (!filePath) {
        // Evita Directory Traversal ou arquivo ausente
        const normalizedRoot = path.normalize(path.join(BASE_DIR, pathname));
        if (!normalizedRoot.startsWith(BASE_DIR)) {
            res.writeHead(403);
            res.end('Acesso Negado');
            return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Arquivo não encontrado: ' + pathname);
        return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store, no-cache, must-revalidate'
    });

    fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`\n======================================================`);
    console.log(`🚀 SERVIDOR LOCAL DE TESTES RODANDO!`);
    console.log(`👉 Abra no navegador: http://localhost:${PORT}`);
    console.log(`======================================================\n`);
});
