// Copyright (C) 2017-2026 Smart code 203358507

import { LocalLibraryItem, LocalLibraryStorageType } from './types';

const DB_NAME = 'stremio-local-library';
const DB_VERSION = 1;
const ITEMS_STORE = 'items';
const BLOBS_STORE = 'blobs';
const OPFS_DIR_NAME = 'stremio-local-library';

let dbPromise: Promise<IDBDatabase> | null = null;

export const isOpfsSupported = (): boolean => {
    return typeof navigator !== 'undefined' &&
        typeof navigator.storage !== 'undefined' &&
        typeof navigator.storage.getDirectory === 'function';
};

const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) {
        return dbPromise;
    }

    dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(ITEMS_STORE)) {
                db.createObjectStore(ITEMS_STORE, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(BLOBS_STORE)) {
                db.createObjectStore(BLOBS_STORE, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
            dbPromise = null;
            reject(request.error);
        };
    });

    return dbPromise;
};

export const getAllItemMetas = async (): Promise<LocalLibraryItem[]> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(ITEMS_STORE, 'readonly');
        const store = tx.objectStore(ITEMS_STORE);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as LocalLibraryItem[]) ?? []);
        req.onerror = () => reject(req.error);
    });
};

export const saveItemMeta = async (item: LocalLibraryItem): Promise<void> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(ITEMS_STORE, 'readwrite');
        const store = tx.objectStore(ITEMS_STORE);
        store.put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
};

export const deleteItemMeta = async (id: string): Promise<void> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(ITEMS_STORE, 'readwrite');
        tx.objectStore(ITEMS_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
};

const getOpfsDir = async (): Promise<FileSystemDirectoryHandle> => {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
};

const saveBlobToIdb = async (id: string, blob: Blob): Promise<void> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BLOBS_STORE, 'readwrite');
        tx.objectStore(BLOBS_STORE).put({ id, blob });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
};

const getBlobFromIdb = async (id: string): Promise<Blob | null> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BLOBS_STORE, 'readonly');
        const req = tx.objectStore(BLOBS_STORE).get(id);
        req.onsuccess = () => {
            const record = req.result as { id: string, blob: Blob } | undefined;
            resolve(record?.blob ?? null);
        };
        req.onerror = () => reject(req.error);
    });
};

const deleteBlobFromIdb = async (id: string): Promise<void> => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BLOBS_STORE, 'readwrite');
        tx.objectStore(BLOBS_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
};

export const writeStreamToStorage = async (
    id: string,
    body: ReadableStream<Uint8Array>,
    mimeType: string,
    appendOffset: number,
    onBytesWritten: (downloadedBytes: number) => void,
    signal: AbortSignal,
): Promise<{ storageType: LocalLibraryStorageType, downloadedBytes: number }> => {
    const reader = body.getReader();

    if (isOpfsSupported()) {
        const dir = await getOpfsDir();
        const fileHandle = await dir.getFileHandle(id, { create: true });
        const keepExistingData = appendOffset > 0;
        const writable = await fileHandle.createWritable({ keepExistingData });
        let downloadedBytes = appendOffset;

        try {
            if (keepExistingData) {
                await writable.seek(appendOffset);
            }
            while (true) {
                if (signal.aborted) {
                    throw new DOMException('Aborted', 'AbortError');
                }
                const { done, value } = await reader.read();
                if (done) {
                    break;
                }
                if (value && value.byteLength > 0) {
                    await writable.write(value as unknown as BufferSource);
                    downloadedBytes += value.byteLength;
                    onBytesWritten(downloadedBytes);
                }
            }
            await writable.close();
            return { storageType: 'opfs', downloadedBytes };
        } catch (error) {
            try {
                await reader.cancel();
            } catch {
                // ignore
            }
            if ((error as Error)?.name === 'AbortError') {
                // Flush partial data on pause so resume can continue from downloadedBytes
                try {
                    await writable.close();
                } catch {
                    // ignore
                }
            } else {
                try {
                    await writable.abort();
                } catch {
                    // ignore
                }
            }
            throw error;
        }
    }

    const existingBlob = appendOffset > 0 ? await getBlobFromIdb(id) : null;
    const chunks: BlobPart[] = existingBlob ? [existingBlob] : [];
    let downloadedBytes = existingBlob ? existingBlob.size : 0;

    try {
        while (true) {
            if (signal.aborted) {
                throw new DOMException('Aborted', 'AbortError');
            }
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            if (value && value.byteLength > 0) {
                chunks.push(value as unknown as BlobPart);
                downloadedBytes += value.byteLength;
                onBytesWritten(downloadedBytes);
            }
        }
        const blob = new Blob(chunks, { type: mimeType || 'video/mp4' });
        await saveBlobToIdb(id, blob);
        return { storageType: 'idb', downloadedBytes };
    } catch (error) {
        try {
            await reader.cancel();
        } catch {
            // ignore
        }
        if ((error as Error)?.name === 'AbortError' && chunks.length > 0) {
            try {
                const partialBlob = new Blob(chunks, { type: mimeType || 'video/mp4' });
                await saveBlobToIdb(id, partialBlob);
            } catch {
                // ignore
            }
        }
        throw error;
    }
};

export const saveFileToStorage = async (
    id: string,
    file: File,
): Promise<LocalLibraryStorageType> => {
    if (isOpfsSupported()) {
        const dir = await getOpfsDir();
        const fileHandle = await dir.getFileHandle(id, { create: true });
        const writable = await fileHandle.createWritable();
        try {
            const reader = file.stream().getReader();
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                    await writable.write(value as unknown as BufferSource);
                }
            }
            await writable.close();
            return 'opfs';
        } catch (error) {
            try {
                await writable.abort();
            } catch {
                // ignore
            }
            throw error;
        }
    }

    await saveBlobToIdb(id, file);
    return 'idb';
};

export const getPlayableBlobUrl = async (id: string, storageType: LocalLibraryStorageType): Promise<string | null> => {
    if (storageType === 'opfs' && isOpfsSupported()) {
        try {
            const dir = await getOpfsDir();
            const fileHandle = await dir.getFileHandle(id);
            const file = await fileHandle.getFile();
            return URL.createObjectURL(file);
        } catch {
            return null;
        }
    }

    const blob = await getBlobFromIdb(id);
    return blob ? URL.createObjectURL(blob) : null;
};

export const exportStorageFile = async (
    id: string,
    storageType: LocalLibraryStorageType,
    fileName: string,
): Promise<boolean> => {
    const url = await getPlayableBlobUrl(id, storageType);
    if (!url) return false;

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName || 'video.mp4';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
};

export const deleteStorageFile = async (id: string, storageType: LocalLibraryStorageType): Promise<void> => {
    if (storageType === 'opfs' && isOpfsSupported()) {
        try {
            const dir = await getOpfsDir();
            await dir.removeEntry(id);
        } catch {
            // ignore if already removed
        }
    }
    try {
        await deleteBlobFromIdb(id);
    } catch {
        // ignore
    }
};

export const getStorageEstimate = async (): Promise<{ usage: number, quota: number } | null> => {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
        return null;
    }
    try {
        const estimate = await navigator.storage.estimate();
        return {
            usage: estimate.usage ?? 0,
            quota: estimate.quota ?? 0,
        };
    } catch {
        return null;
    }
};
