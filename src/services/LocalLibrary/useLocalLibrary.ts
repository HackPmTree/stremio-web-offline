// Copyright (C) 2017-2026 Smart code 203358507

import { useCallback, useEffect, useState } from 'react';
import localLibraryService from './LocalLibraryService';
import { DownloadRequest, LocalLibraryItem, StorageEstimate } from './types';

const useLocalLibrary = () => {
    const [items, setItems] = useState<LocalLibraryItem[]>(() => localLibraryService.getItems());
    const [storageEstimate, setStorageEstimate] = useState<StorageEstimate | null>(() => localLibraryService.getCachedStorageEstimate());

    useEffect(() => {
        const onChange = () => {
            setItems(localLibraryService.getItems());
            setStorageEstimate(localLibraryService.getCachedStorageEstimate());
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

    return {
        items,
        storageEstimate,
        startDownload,
        retryDownload,
        cancelDownload,
        removeItem,
        importFiles,
    };
};

export default useLocalLibrary;
