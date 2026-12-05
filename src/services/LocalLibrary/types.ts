// Copyright (C) 2017-2026 Smart code 203358507

export type LocalLibraryStatus = 'downloading' | 'completed' | 'error';

export type LocalLibraryStorageType = 'opfs' | 'idb';

export type LocalLibraryItem = {
    id: string,
    title: string,
    subtitle: string,
    poster: string | null,
    type: string,
    metaId: string | null,
    videoId: string | null,
    streamTransportUrl: string | null,
    metaTransportUrl: string | null,
    streamKey: string | null,
    sourceUrl: string | null,
    fileName: string,
    mimeType: string,
    status: LocalLibraryStatus,
    downloadedBytes: number,
    totalBytes: number,
    speedBytesPerSec: number,
    progress: number,
    error: string | null,
    storageType: LocalLibraryStorageType,
    createdAt: number,
    updatedAt: number,
};

export type DownloadRequest = {
    url: string,
    title: string,
    subtitle?: string,
    poster?: string | null,
    type?: string,
    metaId?: string | null,
    videoId?: string | null,
    streamTransportUrl?: string | null,
    metaTransportUrl?: string | null,
    streamKey?: string | null,
    fileName?: string,
};

export type StorageEstimate = {
    usage: number,
    quota: number,
};
