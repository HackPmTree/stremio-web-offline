// Copyright (C) 2017-2026 Smart code 203358507

import EventEmitter from 'eventemitter3';
import {
    deleteItemMeta,
    deleteStorageFile,
    exportStorageFile,
    getAllItemMetas,
    getPlayableBlobUrl,
    getStorageEstimate,
    isOpfsSupported,
    saveFileToStorage,
    saveItemMeta,
    writeStreamToStorage,
} from './storage';
import { DownloadRequest, LocalLibraryItem, LocalSubtitleTrack, StorageEstimate } from './types';

const MAX_CONCURRENT_DOWNLOADS = 2;
const MAX_STORAGE_KEY = 'stremio_local_library_max_bytes';

const createId = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `local_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

const inferFileName = (url: string, fallbackTitle: string): string => {
    try {
        const parsed = new URL(url);
        const lastSegment = parsed.pathname.split('/').filter(Boolean).pop();
        if (lastSegment && lastSegment.includes('.')) {
            return decodeURIComponent(lastSegment);
        }
    } catch {
        // ignore
    }
    const safeTitle = fallbackTitle.replace(/[^a-zA-Z0-9а-яА-ЯёЁ._-]+/g, '_').slice(0, 60) || 'video';
    return `${safeTitle}.mp4`;
};

const inferVideoMimeType = (headerMimeType: string | null, fileName: string): string => {
    const clean = headerMimeType?.split(';')[0]?.trim().toLowerCase() || '';
    if (clean && clean !== 'application/octet-stream' && clean !== 'binary/octet-stream') {
        return clean;
    }
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.webm')) return 'video/webm';
    if (lower.endsWith('.mkv')) return 'video/x-matroska';
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.avi')) return 'video/x-msvideo';
    if (lower.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
    return 'video/mp4';
};

const fetchWithCorsFallback = async (
    url: string,
    signal: AbortSignal,
    rangeStart: number,
): Promise<Response> => {
    const headers: HeadersInit = rangeStart > 0 ? { Range: `bytes=${rangeStart}-` } : {};
    try {
        return await fetch(url, { signal, headers });
    } catch (error) {
        if ((error as Error)?.name === 'AbortError') {
            throw error;
        }
        if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
            const proxyUrl = `/local-download-proxy?url=${encodeURIComponent(url)}`;
            return await fetch(proxyUrl, { signal, headers });
        }
        throw error;
    }
};

class LocalLibraryService extends EventEmitter {
    private items = new Map<string, LocalLibraryItem>();
    private abortControllers = new Map<string, AbortController>();
    private pausedIds = new Set<string>();
    private initialized = false;
    private initPromise: Promise<void> | null = null;
    private storageEstimate: StorageEstimate | null = null;
    private maxStorageBytes = 0;

    constructor() {
        super();
        try {
            const saved = localStorage.getItem(MAX_STORAGE_KEY);
            if (saved) {
                const parsed = Number(saved);
                if (Number.isFinite(parsed) && parsed >= 0) {
                    this.maxStorageBytes = parsed;
                }
            }
        } catch {
            // ignore
        }
    }

    async init(): Promise<void> {
        if (this.initialized) return;
        if (this.initPromise) return this.initPromise;

        this.initPromise = (async () => {
            try {
                const metas = await getAllItemMetas();
                for (const meta of metas) {
                    if (meta.status === 'downloading' || meta.status === 'queued') {
                        const paused: LocalLibraryItem = {
                            ...meta,
                            status: 'paused',
                            speedBytesPerSec: 0,
                            error: null,
                            updatedAt: Date.now(),
                        };
                        this.items.set(paused.id, paused);
                        await saveItemMeta(paused);
                    } else {
                        this.items.set(meta.id, meta);
                    }
                }
                this.storageEstimate = await getStorageEstimate();
            } catch (error) {
                console.error('LocalLibraryService init failed:', error);
            } finally {
                this.initialized = true;
                this.emit('change');
            }
        })();

        return this.initPromise;
    }

    getItems(): LocalLibraryItem[] {
        return Array.from(this.items.values()).sort((a, b) => b.createdAt - a.createdAt);
    }

    getItem(id: string): LocalLibraryItem | null {
        return this.items.get(id) ?? null;
    }

    getItemByStreamKey(streamKey: string | null | undefined): LocalLibraryItem | null {
        if (!streamKey) return null;
        for (const item of this.items.values()) {
            if (item.streamKey === streamKey) {
                return item;
            }
        }
        return null;
    }

    getCachedStorageEstimate(): StorageEstimate | null {
        return this.storageEstimate;
    }

    getMaxStorageBytes(): number {
        return this.maxStorageBytes;
    }

    setMaxStorageBytes(bytesLimit: number): void {
        this.maxStorageBytes = Math.max(0, bytesLimit);
        try {
            localStorage.setItem(MAX_STORAGE_KEY, String(this.maxStorageBytes));
        } catch {
            // ignore
        }
        this.emit('change');
    }

    getTotalLocalBytes(): number {
        let sum = 0;
        for (const item of this.items.values()) {
            sum += item.downloadedBytes || 0;
        }
        return sum;
    }

    async refreshStorageEstimate(): Promise<void> {
        this.storageEstimate = await getStorageEstimate();
        this.emit('change');
    }

    private async enforceStorageLimit(): Promise<boolean> {
        if (this.maxStorageBytes <= 0) return true;
        if (this.getTotalLocalBytes() < this.maxStorageBytes) return true;

        // Auto-evict oldest watched items to free space
        const watchedOldestFirst = this.getItems()
            .filter((item) => item.status === 'completed' && item.watched)
            .sort((a, b) => a.updatedAt - b.updatedAt);

        for (const candidate of watchedOldestFirst) {
            await this.removeItem(candidate.id);
            if (this.getTotalLocalBytes() < this.maxStorageBytes) {
                return true;
            }
        }

        return this.getTotalLocalBytes() < this.maxStorageBytes;
    }

    private processQueue(): void {
        const activeCount = this.abortControllers.size;
        if (activeCount >= MAX_CONCURRENT_DOWNLOADS) return;

        const queued = this.getItems()
            .filter((item) => item.status === 'queued' && item.sourceUrl)
            .sort((a, b) => a.createdAt - b.createdAt);

        let slots = MAX_CONCURRENT_DOWNLOADS - activeCount;
        for (const item of queued) {
            if (slots <= 0) break;
            slots -= 1;
            const updated: LocalLibraryItem = {
                ...item,
                status: 'downloading',
                error: null,
                updatedAt: Date.now(),
            };
            this.items.set(item.id, updated);
            void saveItemMeta(updated);
            void this.executeDownload(item.id, item.sourceUrl!, item.downloadedBytes);
        }
        this.emit('change');
    }

    async startDownload(request: DownloadRequest): Promise<LocalLibraryItem> {
        await this.init();

        if (request.streamKey) {
            const existing = this.getItemByStreamKey(request.streamKey);
            if (existing && (existing.status === 'downloading' || existing.status === 'queued' || existing.status === 'completed')) {
                return existing;
            }
            if (existing && existing.status === 'paused') {
                await this.resumeDownload(existing.id);
                return this.items.get(existing.id) ?? existing;
            }
            if (existing && existing.status === 'error') {
                await this.removeItem(existing.id);
            }
        }

        const hasSpace = await this.enforceStorageLimit();
        const id = createId();
        const now = Date.now();
        const shouldQueue = this.abortControllers.size >= MAX_CONCURRENT_DOWNLOADS;

        const item: LocalLibraryItem = {
            id,
            title: request.title || 'Untitled Video',
            subtitle: request.subtitle || '',
            poster: request.poster ?? null,
            type: request.type || 'other',
            metaId: request.metaId ?? null,
            videoId: request.videoId ?? null,
            streamTransportUrl: request.streamTransportUrl ?? null,
            metaTransportUrl: request.metaTransportUrl ?? null,
            streamKey: request.streamKey ?? null,
            sourceUrl: request.url,
            fileName: request.fileName || inferFileName(request.url, request.title),
            mimeType: 'video/mp4',
            status: !hasSpace ? 'error' : (shouldQueue ? 'queued' : 'downloading'),
            downloadedBytes: 0,
            totalBytes: 0,
            speedBytesPerSec: 0,
            progress: 0,
            error: !hasSpace ? 'Превышен лимит локального хранилища' : null,
            storageType: isOpfsSupported() ? 'opfs' : 'idb',
            subtitles: [],
            lastPositionSec: 0,
            durationSec: 0,
            watched: false,
            createdAt: now,
            updatedAt: now,
        };

        this.items.set(id, item);
        await saveItemMeta(item);
        this.emit('change');

        if (hasSpace && !shouldQueue) {
            void this.executeDownload(id, request.url, 0);
        }
        return item;
    }

    async pauseDownload(id: string): Promise<void> {
        await this.init();
        const item = this.items.get(id);
        if (!item) return;

        if (item.status === 'queued') {
            const pausedItem: LocalLibraryItem = {
                ...item,
                status: 'paused',
                speedBytesPerSec: 0,
                updatedAt: Date.now(),
            };
            this.items.set(id, pausedItem);
            await saveItemMeta(pausedItem);
            this.emit('change');
            return;
        }

        if (item.status !== 'downloading') return;
        this.pausedIds.add(id);
        const controller = this.abortControllers.get(id);
        if (controller) {
            controller.abort();
        }
    }

    async resumeDownload(id: string): Promise<void> {
        await this.init();
        const existing = this.items.get(id);
        if (!existing || !existing.sourceUrl) return;
        if (existing.status === 'downloading' || existing.status === 'completed') return;

        this.pausedIds.delete(id);
        const shouldQueue = this.abortControllers.size >= MAX_CONCURRENT_DOWNLOADS;
        const updated: LocalLibraryItem = {
            ...existing,
            status: shouldQueue ? 'queued' : 'downloading',
            speedBytesPerSec: 0,
            error: null,
            updatedAt: Date.now(),
        };
        this.items.set(id, updated);
        await saveItemMeta(updated);
        this.emit('change');

        if (!shouldQueue) {
            void this.executeDownload(id, existing.sourceUrl, existing.downloadedBytes || 0);
        }
    }

    async retryDownload(id: string): Promise<void> {
        await this.init();
        const existing = this.items.get(id);
        if (!existing || !existing.sourceUrl) return;

        const updated: LocalLibraryItem = {
            ...existing,
            status: 'paused',
            downloadedBytes: 0,
            speedBytesPerSec: 0,
            progress: 0,
            error: null,
            updatedAt: Date.now(),
        };
        this.items.set(id, updated);
        await saveItemMeta(updated);
        await this.resumeDownload(id);
    }

    private async executeDownload(id: string, url: string, requestedOffset: number): Promise<void> {
        const controller = new AbortController();
        this.abortControllers.set(id, controller);

        try {
            const isTorrentEndpoint = url.startsWith('/local-torrent-stream');
            const effectiveOffset = isTorrentEndpoint ? 0 : requestedOffset;
            const response = await fetchWithCorsFallback(url, controller.signal, effectiveOffset);

            if (!response.ok) {
                throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
            }
            if (!response.body) {
                throw new Error('Response body is not readable');
            }

            const current = this.items.get(id);
            if (!current) return;

            const isPartial = response.status === 206 && effectiveOffset > 0;
            const appendOffset = isPartial ? effectiveOffset : 0;

            const contentDisposition = response.headers.get('content-disposition') || '';
            const cdMatch = contentDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
            const resolvedFileName = cdMatch?.[1] ? decodeURIComponent(cdMatch[1]) : current.fileName;

            const contentLengthHeader = response.headers.get('content-length');
            const bodyLength = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;
            const totalBytes = Number.isFinite(bodyLength) && bodyLength > 0
                ? appendOffset + bodyLength
                : current.totalBytes;

            const mimeType = inferVideoMimeType(response.headers.get('content-type'), resolvedFileName);

            this.items.set(id, {
                ...current,
                fileName: resolvedFileName,
                downloadedBytes: appendOffset,
                totalBytes,
                mimeType,
                updatedAt: Date.now(),
            });
            this.emit('change');

            let lastEmitTime = Date.now();
            let lastBytes = appendOffset;

            const result = await writeStreamToStorage(
                id,
                response.body,
                mimeType,
                appendOffset,
                (downloadedBytes) => {
                    const now = Date.now();
                    const elapsedMs = now - lastEmitTime;
                    if (elapsedMs < 250) return;

                    const deltaBytes = downloadedBytes - lastBytes;
                    const speedBytesPerSec = elapsedMs > 0 ? Math.round((deltaBytes * 1000) / elapsedMs) : 0;
                    lastEmitTime = now;
                    lastBytes = downloadedBytes;

                    const item = this.items.get(id);
                    if (!item) return;

                    const effectiveTotal = item.totalBytes > 0 ? item.totalBytes : downloadedBytes;
                    const progress = item.totalBytes > 0
                        ? Math.min(99.9, (downloadedBytes / item.totalBytes) * 100)
                        : 0;

                    this.items.set(id, {
                        ...item,
                        downloadedBytes,
                        totalBytes: effectiveTotal,
                        speedBytesPerSec,
                        progress,
                        updatedAt: now,
                    });
                    this.emit('change');
                },
                controller.signal,
            );

            const completedItem = this.items.get(id);
            if (!completedItem) return;

            const finalItem: LocalLibraryItem = {
                ...completedItem,
                status: 'completed',
                storageType: result.storageType,
                downloadedBytes: result.downloadedBytes,
                totalBytes: Math.max(completedItem.totalBytes, result.downloadedBytes),
                speedBytesPerSec: 0,
                progress: 100,
                error: null,
                updatedAt: Date.now(),
            };
            this.items.set(id, finalItem);
            await saveItemMeta(finalItem);
            await this.refreshStorageEstimate();
        } catch (error) {
            if ((error as Error)?.name === 'AbortError') {
                if (this.pausedIds.has(id)) {
                    this.pausedIds.delete(id);
                    const item = this.items.get(id);
                    if (item) {
                        const pausedItem: LocalLibraryItem = {
                            ...item,
                            status: 'paused',
                            speedBytesPerSec: 0,
                            updatedAt: Date.now(),
                        };
                        this.items.set(id, pausedItem);
                        await saveItemMeta(pausedItem);
                        this.emit('change');
                    }
                }
                return;
            }
            const item = this.items.get(id);
            if (!item) return;

            const message = error instanceof TypeError
                ? 'Network or CORS error while downloading stream'
                : (error as Error)?.message || 'Download failed';

            const failedItem: LocalLibraryItem = {
                ...item,
                status: 'error',
                speedBytesPerSec: 0,
                error: message,
                updatedAt: Date.now(),
            };
            this.items.set(id, failedItem);
            await saveItemMeta(failedItem);
            this.emit('change');
        } finally {
            this.abortControllers.delete(id);
            this.processQueue();
        }
    }

    async importFiles(files: FileList | File[]): Promise<LocalLibraryItem[]> {
        await this.init();
        const imported: LocalLibraryItem[] = [];
        const fileArray = Array.from(files);

        for (const file of fileArray) {
            const id = createId();
            const now = Date.now();
            const storageType = await saveFileToStorage(id, file);
            const titleWithoutExt = file.name.replace(/\.[^/.]+$/, '');

            const item: LocalLibraryItem = {
                id,
                title: titleWithoutExt || file.name,
                subtitle: 'Local file',
                poster: null,
                type: 'other',
                metaId: null,
                videoId: null,
                streamTransportUrl: null,
                metaTransportUrl: null,
                streamKey: null,
                sourceUrl: null,
                fileName: file.name,
                mimeType: inferVideoMimeType(file.type, file.name),
                status: 'completed',
                downloadedBytes: file.size,
                totalBytes: file.size,
                speedBytesPerSec: 0,
                progress: 100,
                error: null,
                storageType,
                subtitles: [],
                lastPositionSec: 0,
                durationSec: 0,
                watched: false,
                createdAt: now,
                updatedAt: now,
            };

            this.items.set(id, item);
            await saveItemMeta(item);
            imported.push(item);
        }

        await this.refreshStorageEstimate();
        return imported;
    }

    async attachSubtitleFile(id: string, file: File): Promise<LocalSubtitleTrack | null> {
        await this.init();
        const item = this.items.get(id);
        if (!item) return null;

        const content = await file.text();
        const lower = file.name.toLowerCase();
        const format: 'srt' | 'vtt' = lower.endsWith('.vtt') ? 'vtt' : 'srt';
        const track: LocalSubtitleTrack = {
            id: createId(),
            lang: 'ru',
            label: file.name.replace(/\.[^/.]+$/, '') || 'Subtitles',
            content,
            format,
        };

        const updated: LocalLibraryItem = {
            ...item,
            subtitles: [...(item.subtitles ?? []), track],
            updatedAt: Date.now(),
        };
        this.items.set(id, updated);
        await saveItemMeta(updated);
        this.emit('change');
        return track;
    }

    async removeSubtitle(id: string, subtitleId: string): Promise<void> {
        await this.init();
        const item = this.items.get(id);
        if (!item) return;

        const updated: LocalLibraryItem = {
            ...item,
            subtitles: (item.subtitles ?? []).filter((s) => s.id !== subtitleId),
            updatedAt: Date.now(),
        };
        this.items.set(id, updated);
        await saveItemMeta(updated);
        this.emit('change');
    }

    async updatePlaybackProgress(id: string, positionSec: number, durationSec: number): Promise<void> {
        const item = this.items.get(id);
        if (!item) return;

        const watched = item.watched || (durationSec > 60 && positionSec / durationSec >= 0.9);
        const updated: LocalLibraryItem = {
            ...item,
            lastPositionSec: Math.max(0, Math.round(positionSec)),
            durationSec: Math.max(0, Math.round(durationSec)),
            watched,
            updatedAt: Date.now(),
        };
        this.items.set(id, updated);
        await saveItemMeta(updated);
        this.emit('change');
    }

    async clearWatched(): Promise<number> {
        await this.init();
        const watchedIds = this.getItems()
            .filter((item) => item.status === 'completed' && item.watched)
            .map((item) => item.id);

        for (const id of watchedIds) {
            await this.removeItem(id);
        }
        return watchedIds.length;
    }

    async exportItem(id: string): Promise<boolean> {
        await this.init();
        const item = this.items.get(id);
        if (!item || item.status !== 'completed') return false;
        return exportStorageFile(id, item.storageType, item.fileName);
    }

    async cancelDownload(id: string): Promise<void> {
        this.pausedIds.delete(id);
        const controller = this.abortControllers.get(id);
        if (controller) {
            controller.abort();
            this.abortControllers.delete(id);
        }
        await this.removeItem(id);
    }

    async removeItem(id: string): Promise<void> {
        await this.init();
        this.pausedIds.delete(id);
        const controller = this.abortControllers.get(id);
        if (controller) {
            controller.abort();
            this.abortControllers.delete(id);
        }

        const existing = this.items.get(id);
        this.items.delete(id);
        await deleteItemMeta(id);
        if (existing) {
            await deleteStorageFile(id, existing.storageType);
        }
        await this.refreshStorageEstimate();
        this.processQueue();
    }

    async getPlayableMedia(id: string): Promise<{
        url: string,
        mimeType: string,
        subtitles: LocalSubtitleTrack[],
        lastPositionSec: number,
    } | null> {
        await this.init();
        const item = this.items.get(id);
        if (!item || item.status !== 'completed') {
            return null;
        }
        const url = await getPlayableBlobUrl(id, item.storageType);
        if (!url) return null;
        return {
            url,
            mimeType: inferVideoMimeType(item.mimeType, item.fileName),
            subtitles: item.subtitles ?? [],
            lastPositionSec: item.lastPositionSec ?? 0,
        };
    }

    async getPlayableUrl(id: string): Promise<string | null> {
        const media = await this.getPlayableMedia(id);
        return media?.url ?? null;
    }
}

export const getStreamKey = (stream: { url?: string, infoHash?: string, fileIdx?: number } | null | undefined, resolvedUrl?: string | null): string | null => {
    if (resolvedUrl) return resolvedUrl;
    if (stream?.url) return stream.url;
    if (stream?.infoHash) return `${stream.infoHash}:${stream.fileIdx ?? 0}`;
    return null;
};

export const localLibraryService = new LocalLibraryService();
export default localLibraryService;
