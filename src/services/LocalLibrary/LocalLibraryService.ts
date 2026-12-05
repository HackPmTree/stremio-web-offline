// Copyright (C) 2017-2026 Smart code 203358507

import EventEmitter from 'eventemitter3';
import {
    deleteItemMeta,
    deleteStorageFile,
    getAllItemMetas,
    getPlayableBlobUrl,
    getStorageEstimate,
    isOpfsSupported,
    saveFileToStorage,
    saveItemMeta,
    writeStreamToStorage,
} from './storage';
import { DownloadRequest, LocalLibraryItem, StorageEstimate } from './types';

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

class LocalLibraryService extends EventEmitter {
    private items: Map<string, LocalLibraryItem> = new Map();
    private abortControllers: Map<string, AbortController> = new Map();
    private initialized = false;
    private initPromise: Promise<void> | null = null;
    private storageEstimate: StorageEstimate | null = null;

    async init(): Promise<void> {
        if (this.initialized) return;
        if (this.initPromise) return this.initPromise;

        this.initPromise = (async () => {
            try {
                const metas = await getAllItemMetas();
                for (const meta of metas) {
                    if (meta.status === 'downloading') {
                        const interrupted: LocalLibraryItem = {
                            ...meta,
                            status: 'error',
                            speedBytesPerSec: 0,
                            error: 'Download interrupted',
                            updatedAt: Date.now(),
                        };
                        this.items.set(interrupted.id, interrupted);
                        await saveItemMeta(interrupted);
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

    async refreshStorageEstimate(): Promise<void> {
        this.storageEstimate = await getStorageEstimate();
        this.emit('change');
    }

    async startDownload(request: DownloadRequest): Promise<LocalLibraryItem> {
        await this.init();

        if (request.streamKey) {
            const existing = this.getItemByStreamKey(request.streamKey);
            if (existing && (existing.status === 'downloading' || existing.status === 'completed')) {
                return existing;
            }
            if (existing && existing.status === 'error') {
                await this.removeItem(existing.id);
            }
        }

        const id = createId();
        const now = Date.now();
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
            status: 'downloading',
            downloadedBytes: 0,
            totalBytes: 0,
            speedBytesPerSec: 0,
            progress: 0,
            error: null,
            storageType: isOpfsSupported() ? 'opfs' : 'idb',
            createdAt: now,
            updatedAt: now,
        };

        this.items.set(id, item);
        await saveItemMeta(item);
        this.emit('change');

        void this.executeDownload(id, request.url);
        return item;
    }

    async retryDownload(id: string): Promise<void> {
        await this.init();
        const existing = this.items.get(id);
        if (!existing || !existing.sourceUrl) return;

        const updated: LocalLibraryItem = {
            ...existing,
            status: 'downloading',
            downloadedBytes: 0,
            speedBytesPerSec: 0,
            progress: 0,
            error: null,
            updatedAt: Date.now(),
        };
        this.items.set(id, updated);
        await saveItemMeta(updated);
        this.emit('change');

        void this.executeDownload(id, existing.sourceUrl);
    }

    private async executeDownload(id: string, url: string): Promise<void> {
        const controller = new AbortController();
        this.abortControllers.set(id, controller);

        try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) {
                throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
            }
            if (!response.body) {
                throw new Error('Response body is not readable');
            }

            const contentLengthHeader = response.headers.get('content-length');
            const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;
            const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'video/mp4';

            const current = this.items.get(id);
            if (!current) return;

            this.items.set(id, {
                ...current,
                totalBytes: Number.isFinite(totalBytes) ? totalBytes : 0,
                mimeType,
                updatedAt: Date.now(),
            });
            this.emit('change');

            let lastEmitTime = Date.now();
            let lastBytes = 0;

            const result = await writeStreamToStorage(
                id,
                response.body,
                mimeType,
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
                mimeType: file.type || 'video/mp4',
                status: 'completed',
                downloadedBytes: file.size,
                totalBytes: file.size,
                speedBytesPerSec: 0,
                progress: 100,
                error: null,
                storageType,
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

    async cancelDownload(id: string): Promise<void> {
        const controller = this.abortControllers.get(id);
        if (controller) {
            controller.abort();
            this.abortControllers.delete(id);
        }
        await this.removeItem(id);
    }

    async removeItem(id: string): Promise<void> {
        await this.init();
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
    }

    async getPlayableUrl(id: string): Promise<string | null> {
        await this.init();
        const item = this.items.get(id);
        if (!item || item.status !== 'completed') {
            return null;
        }
        return getPlayableBlobUrl(id, item.storageType);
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
