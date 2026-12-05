// Copyright (C) 2017-2026 Smart code 203358507

import { LocalLibraryItem } from './types';

type CoreTransport = {
    encodeStream: (stream: { name: string, description: string, url: string }) => Promise<string>,
};

export const openLocalItemInPlayer = async (
    item: LocalLibraryItem,
    transport: CoreTransport,
    navigate: (path: string) => void,
): Promise<void> => {
    const encoded = await transport.encodeStream({
        name: item.title,
        description: item.subtitle || item.fileName,
        url: `local-library://${item.id}`,
    });

    if (typeof encoded !== 'string') {
        throw new Error('Failed to encode local stream');
    }

    const encodedStream = encodeURIComponent(encoded);

    if (item.streamTransportUrl && item.metaTransportUrl && item.type && item.metaId && item.videoId) {
        navigate(
            `/player/${encodedStream}/${encodeURIComponent(item.streamTransportUrl)}/${encodeURIComponent(item.metaTransportUrl)}/${encodeURIComponent(item.type)}/${encodeURIComponent(item.metaId)}/${encodeURIComponent(item.videoId)}`
        );
        return;
    }

    navigate(`/player/${encodedStream}`);
};
