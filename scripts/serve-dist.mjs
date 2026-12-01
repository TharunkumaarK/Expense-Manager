import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const distDir = join(root, 'dist');
const port = Number(process.env.QA_PORT || 4173);

const DEV_PROJECT_REF = 'nyetklojxqnawdtrrhma';
const PROD_PROJECT_REF = 'xrovzkibilgbpawnunle';

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
    '.png': 'image/png'
};

function ensureDevBuild() {
    if (process.env.QA_SKIP_BUILD !== '1') {
        const res = spawnSync('bash', ['scripts/build.sh'], {
            cwd: root,
            env: {
                ...process.env,
                CONTEXT: 'branch-deploy',
                BRANCH: process.env.QA_BUILD_BRANCH || 'test'
            },
            encoding: 'utf8'
        });
        if (res.status !== 0) {
            throw new Error(`Dev build failed:\n${res.stdout}\n${res.stderr}`);
        }
    }

    if (!existsSync(join(distDir, 'index.html'))) {
        throw new Error('dist/index.html is missing after build.');
    }

    const headersText = readFileSync(join(distDir, '_headers'), 'utf8');
    if (headersText.includes(PROD_PROJECT_REF) || !headersText.includes(DEV_PROJECT_REF)) {
        throw new Error('Environment safety check failed: dist/_headers does not strictly target development Supabase.');
    }

    const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
    const appAssetMatch = indexHtml.match(/assets\/app-[a-f0-9]+\.js/);
    if (!appAssetMatch) {
        throw new Error('Environment safety check failed: compiled app bundle not found in dist/index.html.');
    }
    const appBundle = readFileSync(join(distDir, appAssetMatch[0]), 'utf8');
    const prodConfigText = readFileSync(join(root, 'js/supabase-config.prod.js'), 'utf8');
    const prodKeyMatch = prodConfigText.match(/sb_publishable_[A-Za-z0-9_-]+/);
    const prodPublishableKey = prodKeyMatch ? prodKeyMatch[0] : '';

    if (
        !appBundle.includes(`projectRef:"${DEV_PROJECT_REF}"`) &&
        !appBundle.includes(`"projectRef":"${DEV_PROJECT_REF}"`)
    ) {
        throw new Error('Environment safety check failed: compiled app bundle does not inject development SUPABASE_CONFIG.');
    }
    if (prodPublishableKey && appBundle.includes(prodPublishableKey)) {
        throw new Error('Environment safety check failed: compiled app bundle contains production publishableKey.');
    }
}

function parseGlobalHeaders() {
    const raw = readFileSync(join(distDir, '_headers'), 'utf8');
    const headers = {};
    let inGlobal = false;
    for (const line of raw.split(/\r?\n/)) {
        if (line.trim() === '/*') {
            inGlobal = true;
            continue;
        }
        if (inGlobal) {
            if (!line.trim() || !line.startsWith('  ')) break;
            const idx = line.indexOf(':');
            if (idx > 0) {
                headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
            }
        }
    }
    return headers;
}

ensureDevBuild();
const securityHeaders = parseGlobalHeaders();

const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/') relPath = '/index.html';

    const resolved = normalize(join(distDir, relPath));
    if (!resolved.startsWith(distDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    if (!existsSync(resolved) || !statSync(resolved).isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
    }

    const ext = extname(resolved);
    const cacheHeader = relPath.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache';

    res.writeHead(200, {
        ...securityHeaders,
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': cacheHeader
    });
    createReadStream(resolved).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
    console.log(`[QA Server] Serving compiled dev dist/ at http://127.0.0.1:${port} (Supabase: ${DEV_PROJECT_REF})`);
});
