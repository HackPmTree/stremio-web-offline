// Copyright (C) 2017-2026 Smart code 203358507

export type LocalLibraryStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'error';

export type LocalLibraryStorageType = 'opfs' | 'idb';

export type LocalSubtitleTrack = {
    id: string,
    lang: string,
    label: string,
    content: string,
    format: 'srt' | 'vtt',
};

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
    subtitles?: LocalSubtitleTrack[],
    lastPositionSec?: number,
    durationSec?: number,
    watched?: boolean,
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
