// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useState } from 'react';
import localLibraryService from './LocalLibraryService';
import { DownloadRequest, LocalLibraryItem, StorageEstimate } from './types';

const useLocalLibrary = () => {
    const [items, setItems] = useState<LocalLibraryItem[]>(() => localLibraryService.getItems());
    const [storageEstimate, setStorageEstimate] = useState<StorageEstimate | null>(() => localLibraryService.getCachedStorageEstimate());
    const [maxStorageBytes, setMaxStorageState] = useState<number>(() => localLibraryService.getMaxStorageBytes());

    useEffect(() => {
        const onChange = () => {
            setItems(localLibraryService.getItems());
            setStorageEstimate(localLibraryService.getCachedStorageEstimate());
            setMaxStorageState(localLibraryService.getMaxStorageBytes());
        };

        localLibraryService.on('change', onChange);
        void localLibraryService.init().then(onChange);

        return () => {
            localLibraryService.off('change', onChange);
        };
    }, []);

    const startDownload = useCallback((request: DownloadRequest) => {
        return localLibraryService.startDownload(request);
    }, []);

    const pauseDownload = useCallback((id: string) => {
        return localLibraryService.pauseDownload(id);
    }, []);

    const resumeDownload = useCallback((id: string) => {
        return localLibraryService.resumeDownload(id);
    }, []);

    const retryDownload = useCallback((id: string) => {
        return localLibraryService.retryDownload(id);
    }, []);

    const cancelDownload = useCallback((id: string) => {
        return localLibraryService.cancelDownload(id);
    }, []);

    const removeItem = useCallback((id: string) => {
        return localLibraryService.removeItem(id);
    }, []);

    const importFiles = useCallback((files: FileList | File[]) => {
        return localLibraryService.importFiles(files);
    }, []);

    const attachSubtitleFile = useCallback((id: string, file: File) => {
        return localLibraryService.attachSubtitleFile(id, file);
    }, []);

    const removeSubtitle = useCallback((id: string, subtitleId: string) => {
        return localLibraryService.removeSubtitle(id, subtitleId);
    }, []);

    const exportItem = useCallback((id: string) => {
        return localLibraryService.exportItem(id);
    }, []);

    const clearWatched = useCallback(() => {
        return localLibraryService.clearWatched();
    }, []);

    const setMaxStorageBytes = useCallback((bytesLimit: number) => {
        localLibraryService.setMaxStorageBytes(bytesLimit);
    }, []);

    return {
        items,
        storageEstimate,
        maxStorageBytes,
        startDownload,
        pauseDownload,
        resumeDownload,
        retryDownload,
        cancelDownload,
        removeItem,
        importFiles,
        attachSubtitleFile,
        removeSubtitle,
        exportItem,
        clearWatched,
        setMaxStorageBytes,
    };
};

export default useLocalLibrary;
