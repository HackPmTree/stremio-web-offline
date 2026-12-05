// Copyright (C) 2017-2026 Smart code 203358507

const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const torrentStream = require('torrent-stream');

const DEFAULT_TRACKERS = [
    'udp://tracker.opentrackr.org:1337/announce',
    'udp://open.stealth.si:80/announce',
    'udp://tracker.torrent.eu.org:451/announce',
    'udp://exodus.desync.com:6969/announce',
    'http://tracker.opentrackr.org:1337/announce',
];

const inferMimeFromName = (fileName) => {
    const lower = (fileName || '').toLowerCase();
    if (lower.endsWith('.webm')) return 'video/webm';
    if (lower.endsWith('.mkv')) return 'video/x-matroska';
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.avi')) return 'video/x-msvideo';
    return 'video/mp4';
};

const handleLocalDownloadProxy = async (req, res) => {
    const targetUrl = req.query?.url;
    if (typeof targetUrl !== 'string' || !/^https?:\/\/.+/i.test(targetUrl)) {
        res.status(400).json({ error: 'Invalid url parameter' });
        return;
    }

    const abortController = new AbortController();
    res.on('close', () => {
        if (!res.writableEnded) {
            abortController.abort();
        }
    });

    try {
        const upstream = await fetch(targetUrl, {
            method: 'GET',
            redirect: 'follow',
            signal: abortController.signal,
        });

        if (!upstream.ok || !upstream.body) {
            res.status(upstream.status || 502).send(upstream.statusText || 'Upstream error');
            return;
        }

        res.setHeader('Access-Control-Allow-Origin', '*');
        const contentType = upstream.headers.get('content-type');
        if (contentType) {
            res.setHeader('Content-Type', contentType);
        }
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) {
            res.setHeader('Content-Length', contentLength);
        }

        const nodeStream = Readable.fromWeb(upstream.body);
        nodeStream.on('error', () => {
            if (!res.headersSent) {
                res.status(502).end();
            } else {
                res.end();
            }
        });
        nodeStream.pipe(res);
    } catch (error) {
        if (error?.name === 'AbortError') {
            return;
        }
        if (!res.headersSent) {
            res.status(502).json({ error: error?.message || 'Proxy fetch failed' });
        }
    }
};

const handleLocalTorrentStream = (req, res) => {
    const query = req.query || {};
    const magnetParam = typeof query.magnet === 'string' ? query.magnet.trim() : '';
    const infoHash = typeof query.infoHash === 'string' ? query.infoHash.trim() : '';
    const fileIdxParam = typeof query.fileIdx === 'string' ? parseInt(query.fileIdx, 10) : NaN;
    const sourcesParam = typeof query.sources === 'string' ? query.sources : '';

    let magnetUri = magnetParam;
    if (!magnetUri && /^[a-fA-F0-9]{40}$|^[a-zA-Z2-7]{32}$/.test(infoHash)) {
        const trackers = [...DEFAULT_TRACKERS];
        if (sourcesParam) {
            for (const src of sourcesParam.split(',')) {
                const cleaned = src.replace(/^tracker:/i, '').trim();
                if (/^(udp|http|https|wss?):\/\//i.test(cleaned) && !trackers.includes(cleaned)) {
                    trackers.push(cleaned);
                }
            }
        }
        const trQuery = trackers.map((t) => `tr=${encodeURIComponent(t)}`).join('&');
        magnetUri = `magnet:?xt=urn:btih:${infoHash}&${trQuery}`;
    }

    if (!magnetUri || !magnetUri.startsWith('magnet:')) {
        res.status(400).json({ error: 'Missing magnet or valid infoHash parameter' });
        return;
    }

    const tmpDir = path.join(os.tmpdir(), `stremio-torrent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const engine = torrentStream(magnetUri, {
        tmp: tmpDir,
        trackers: DEFAULT_TRACKERS,
    });

    let closed = false;
    let fileStream = null;

    const cleanup = () => {
        if (closed) return;
        closed = true;
        if (fileStream) {
            try {
                fileStream.destroy();
            } catch {
                // ignore
            }
        }
        try {
            engine.remove(() => {
                try {
                    engine.destroy();
                } catch {
                    // ignore
                }
            });
        } catch {
            try {
                engine.destroy();
            } catch {
                // ignore
            }
        }
    };

    res.on('close', () => {
        if (!res.writableEnded) {
            cleanup();
        }
    });

    const readyTimeout = setTimeout(() => {
        if (!closed && !res.headersSent) {
            res.status(504).json({ error: 'Timed out waiting for torrent metadata/peers' });
            cleanup();
        }
    }, 45000);

    engine.on('ready', () => {
        clearTimeout(readyTimeout);
        if (closed) return;

        const files = engine.files || [];
        if (files.length === 0) {
            res.status(404).json({ error: 'No files found in torrent' });
            cleanup();
            return;
        }

        let targetFile = Number.isInteger(fileIdxParam) && fileIdxParam >= 0 && fileIdxParam < files.length
            ? files[fileIdxParam]
            : null;

        if (!targetFile) {
            targetFile = files.reduce((largest, f) => (!largest || f.length > largest.length ? f : largest), null);
        }

        if (!targetFile) {
            res.status(404).json({ error: 'Target file not found in torrent' });
            cleanup();
            return;
        }

        targetFile.select();
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', inferMimeFromName(targetFile.name));
        res.setHeader('Content-Length', String(targetFile.length));
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(targetFile.name)}"`);

        fileStream = targetFile.createReadStream();
        fileStream.on('error', () => {
            if (!res.headersSent) {
                res.status(500).end();
            } else {
                res.end();
            }
            cleanup();
        });
        fileStream.on('end', () => {
            cleanup();
        });
        fileStream.pipe(res);
    });
};

module.exports = { handleLocalDownloadProxy, handleLocalTorrentStream };
