#!/usr/bin/env node

// Copyright (C) 2017-2023 Smart code 203358507

const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleLocalDownloadProxy, handleLocalTorrentStream } = require('./local_download_proxy');

const HASHED_ASSETS_CACHE = 'public, max-age=31536000, immutable';
const HTTP_PORT = Number(process.env.PORT) || 8080;

const buildPath = path.resolve(__dirname, 'build');
const hashedAssetsRegex = /^[0-9a-f]{40}$/;

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.ttf': 'font/ttf',
    '.woff2': 'font/woff2',
    '.map': 'application/json',
};

const handleProxy = async (req, res, parsedUrl) => {
    req.query = { url: parsedUrl.searchParams.get('url') };
    return handleLocalDownloadProxy(req, res);
};

const handleTorrent = (req, res, parsedUrl) => {
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());
    return handleLocalTorrentStream(req, res);
};

const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (parsedUrl.pathname === '/local-download-proxy') {
        void handleProxy(req, res, parsedUrl);
        return;
    }

    if (parsedUrl.pathname === '/local-torrent-stream') {
        handleTorrent(req, res, parsedUrl);
        return;
    }

    let reqPath = decodeURIComponent(parsedUrl.pathname);
    if (reqPath === '/') reqPath = '/index.html';

    const filePath = path.resolve(buildPath, `.${reqPath}`);
    if (!filePath.startsWith(buildPath)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            res.writeHead(404, { 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<h1>404! Page not found</h1>');
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const [root] = path.relative(buildPath, filePath).split(path.sep);
        res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': hashedAssetsRegex.test(root) ? HASHED_ASSETS_CACHE : 'no-cache',
        });
        fs.createReadStream(filePath).pipe(res);
    });
});

server.listen(HTTP_PORT, () => console.info(`Server listening on http://localhost:${HTTP_PORT}`));
