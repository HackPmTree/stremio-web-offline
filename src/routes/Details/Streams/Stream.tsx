// Copyright (C) 2017-2026 Smart code 203358507

import React, { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import classNames from 'classnames';
import Icon from '@stremio/stremio-icons/react';
import Button from 'stremio/components/Button';
import Image from 'stremio/components/Image';
import Popup from 'stremio/components/Popup';
import ProgressBar from 'stremio/components/ProgressBar';
import useToast from 'stremio/common/Toast/useToast';
import ensureVideoDownloadUrl from 'stremio/common/ensureVideoDownloadUrl';
import { useCore } from 'stremio/core';
import useRowMenu from 'stremio/common/useRowMenu';
import {
    getStreamKey,
    localLibraryService,
    LocalLibraryItem,
    openLocalItemInPlayer,
} from 'stremio/services/LocalLibrary';
import useStreamPlay from './useStreamPlay';
import styles from './Stream.less';

type Props = {
    className?: string,
    stream: Stream,
    playerType: Settings['playerType'],
    downloadsEnabled: boolean,
    streamingServer: StreamingServer,
    addonName: string,
    videoId?: string | null,
    videoTitle?: string | null,
    videoSeason?: number | null,
    videoEpisode?: number | null,
    videoReleased?: string | null,
    metaItem?: MetaItem | null,
    metaTransportUrl?: string | null,
    streamTransportUrl?: string | null,
    localItems?: LocalLibraryItem[],
    canMarkWatched?: boolean,
    card?: boolean,
    onPlay?: (stream: Stream) => void,
};

type LabelProps = React.ComponentProps<typeof Button> & {
    ref: React.Ref<HTMLDivElement>,
};

type CopyKind = 'streaming' | 'magnet' | 'download';

const COPY_MESSAGES: Record<CopyKind, { success: string, error: string }> = {
    streaming: { success: 'PLAYER_COPY_STREAM_SUCCESS', error: 'PLAYER_COPY_STREAM_ERROR' },
    magnet: { success: 'PLAYER_COPY_MAGNET_LINK_SUCCESS', error: 'PLAYER_COPY_MAGNET_LINK_ERROR' },
    download: { success: 'PLAYER_COPY_DOWNLOAD_LINK_SUCCESS', error: 'PLAYER_COPY_DOWNLOAD_LINK_ERROR' },
};

const renderThumbnailFallback = () => <Icon className={styles['thumbnail-fallback']} name={'ic_broken_link'} />;

const Stream = ({
    className,
    stream,
    playerType,
    downloadsEnabled,
    streamingServer,
    addonName,
    videoId,
    videoTitle,
    videoSeason,
    videoEpisode,
    videoReleased,
    metaItem,
    metaTransportUrl,
    streamTransportUrl,
    localItems,
    canMarkWatched,
    card,
    onPlay,
}: Props) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const toast = useToast();
    const core = useCore();
    const { open, closeMenu, labelProps, menuProps } = useRowMenu();
    const { href, target, download, external, play } = useStreamPlay(stream, playerType, { videoId, videoReleased, canMarkWatched, onPlay });
    const externalPlayer = stream.deepLinks?.externalPlayer;
    const name = stream.name || addonName;
    const lastUsed = stream.lastUsed === true;
    const progress = typeof stream.progress === 'number' && stream.progress > 0 ? stream.progress : null;
    const thumbnail = typeof stream.thumbnail === 'string' && stream.thumbnail.length > 0 ? stream.thumbnail : null;
    const downloadLink = useMemo(() => {
        return ensureVideoDownloadUrl(externalPlayer?.download, [
            streamingServer.baseUrl,
            streamingServer.remoteUrl,
            streamingServer.selected?.transportUrl,
        ]);
    }, [externalPlayer?.download, streamingServer.baseUrl, streamingServer.remoteUrl, streamingServer.selected?.transportUrl]);

    const preDownloadUrl = useMemo(() => {
        const candidate = downloadLink || stream.url || externalPlayer?.streaming || null;
        if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) {
            return candidate;
        }
        if (typeof stream.infoHash === 'string' && stream.infoHash.length > 0) {
            const params = new URLSearchParams();
            params.set('infoHash', stream.infoHash);
            if (typeof stream.fileIdx === 'number') {
                params.set('fileIdx', String(stream.fileIdx));
            }
            if (Array.isArray((stream as { sources?: string[] }).sources) && (stream as { sources?: string[] }).sources!.length > 0) {
                params.set('sources', (stream as { sources?: string[] }).sources!.join(','));
            }
            return `/local-torrent-stream?${params.toString()}`;
        }
        return null;
    }, [downloadLink, stream, externalPlayer?.streaming]);

    const streamKey = useMemo(() => getStreamKey(stream, preDownloadUrl), [stream, preDownloadUrl]);

    const localItem = useMemo(() => {
        if (!localItems || !streamKey) return null;
        return localItems.find((item) => item.streamKey === streamKey) ?? null;
    }, [localItems, streamKey]);

    const onPlayLocal = useCallback(async (event?: React.MouseEvent) => {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        closeMenu();
        if (!localItem || localItem.status !== 'completed') return;
        try {
            await openLocalItemInPlayer(localItem, core.transport, navigate);
        } catch {
            toast.show({ type: 'error', title: 'Не удалось открыть локальное видео', timeout: 4000 });
        }
    }, [localItem, closeMenu, core.transport, navigate, toast]);

    const onPreDownload = useCallback((event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();

        if (localItem?.status === 'downloading') {
            void localLibraryService.cancelDownload(localItem.id);
            toast.show({ type: 'info', title: 'Загрузка отменена', timeout: 3000 });
            return;
        }

        if (localItem?.status === 'completed') {
            void onPlayLocal();
            return;
        }

        if (!preDownloadUrl) {
            toast.show({ type: 'error', title: 'Прямая ссылка для скачивания недоступна', timeout: 4000 });
            return;
        }

        const episodeTag = typeof videoSeason === 'number' && typeof videoEpisode === 'number'
            ? `S${String(videoSeason).padStart(2, '0')}E${String(videoEpisode).padStart(2, '0')}`
            : '';
        const subtitleParts = [episodeTag, videoTitle, name].filter(Boolean);

        void localLibraryService.startDownload({
            url: preDownloadUrl,
            title: metaItem?.name || name,
            subtitle: subtitleParts.join(' · '),
            poster: metaItem?.poster ?? thumbnail ?? null,
            type: metaItem?.type || 'other',
            metaId: metaItem?.id ?? null,
            videoId: videoId ?? null,
            streamTransportUrl: streamTransportUrl ?? null,
            metaTransportUrl: metaTransportUrl ?? null,
            streamKey,
        });

        toast.show({
            type: 'success',
            title: 'Скачивание на устройство начато',
            timeout: 4000,
        });
    }, [
        closeMenu,
        localItem,
        onPlayLocal,
        preDownloadUrl,
        videoSeason,
        videoEpisode,
        videoTitle,
        name,
        metaItem,
        thumbnail,
        videoId,
        streamTransportUrl,
        metaTransportUrl,
        streamKey,
        toast,
    ]);

    const onRemoveLocal = useCallback((event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        if (!localItem) return;
        void localLibraryService.removeItem(localItem.id);
        toast.show({ type: 'info', title: 'Удалено с устройства', timeout: 3000 });
    }, [closeMenu, localItem, toast]);

    const onClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        if (!(event.nativeEvent as Event & { togglePopupPrevented?: boolean }).togglePopupPrevented) {
            play();
        }
    }, [play]);

    const onMenuPlay = useCallback(() => {
        closeMenu();
        play();
    }, [closeMenu, play]);

    const onCopy = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        event.preventDefault();
        closeMenu();
        const kind = event.currentTarget.dataset.link as CopyKind;
        const link = kind === 'download' ? downloadLink : externalPlayer?.[kind];
        if (!link) {
            return;
        }

        navigator.clipboard.writeText(link)
            .then(() => {
                toast.show({ type: 'success', title: t(COPY_MESSAGES[kind].success), timeout: 4000 });
            })
            .catch(() => {
                toast.show({ type: 'error', title: t(COPY_MESSAGES[kind].error), timeout: 4000 });
            });
    }, [externalPlayer, downloadLink, closeMenu, toast, t]);

    const onDownload = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        event.preventDefault();
        closeMenu();
        core.transport.dispatch({
            action: 'StreamingServer',
            args: {
                action: 'AddDownload',
                args: downloadLink,
            }
        });
    }, [downloadLink, closeMenu, core.transport]);

    const renderLabel = useCallback(({ className: labelClassName, children, ref, ...props }: LabelProps) => (
        <Button
            {...props}
            ref={ref}
            className={classNames(labelClassName, styles['stream'], { [styles['last-used']]: lastUsed, [styles['card']]: card })}
            title={addonName}
            href={href ?? undefined}
            target={target}
            download={download}
            data-last-used={lastUsed ? '' : undefined}
            onClick={onClick}
        >
            <div className={styles['info']}>
                <div className={styles['heading']}>
                    {
                        thumbnail !== null ?
                            <div className={styles['thumbnail-container']} title={name}>
                                <Image
                                    className={styles['thumbnail']}
                                    src={thumbnail}
                                    alt={' '}
                                    renderFallback={renderThumbnailFallback}
                                />
                            </div>
                            :
                            <div className={styles['name']} title={name}>{name}</div>
                    }
                    {
                        lastUsed ?
                            <div className={styles['flag']}>{t('DETAILS_LAST_USED', { defaultValue: 'Last used' })}</div>
                            :
                            null
                    }
                    {
                        localItem?.status === 'completed' ?
                            <div className={classNames(styles['flag'], styles['offline-flag'])}>Offline</div>
                            :
                            localItem?.status === 'downloading' ?
                                <div className={classNames(styles['flag'], styles['downloading-flag'])}>
                                    {localItem.progress > 0 ? `${localItem.progress.toFixed(0)}%` : 'Загрузка...'}
                                </div>
                                :
                                null
                    }
                </div>
                {
                    stream.description ?
                        <div className={styles['description']} title={stream.description}>{stream.description}</div>
                        :
                        null
                }
                {
                    localItem?.status === 'downloading' ?
                        <ProgressBar className={styles['progress']} value={localItem.progress / 100} />
                        :
                        progress !== null ?
                            <ProgressBar className={styles['progress']} value={progress} />
                            :
                            null
                }
            </div>
            <div className={styles['actions-group']}>
                {
                    !card && (preDownloadUrl || localItem) ?
                        <Button
                            className={classNames(styles['local-download-btn'], { [styles['completed']]: localItem?.status === 'completed' })}
                            title={
                                localItem?.status === 'completed'
                                    ? 'Смотреть скачанное (Offline)'
                                    : localItem?.status === 'downloading'
                                        ? 'Отменить загрузку'
                                        : 'Скачать заранее на устройство'
                            }
                            onClick={onPreDownload}
                        >
                            <Icon
                                className={styles['icon']}
                                name={
                                    localItem?.status === 'completed'
                                        ? 'local-import'
                                        : localItem?.status === 'downloading'
                                            ? 'close'
                                            : 'download'
                                }
                            />
                        </Button>
                        :
                        null
                }
                <div className={styles['play']} aria-hidden={'true'}>
                    <Icon className={styles['icon']} name={external ? 'open-in-browser' : 'play'} />
                </div>
            </div>
            {children}
        </Button>
    ), [lastUsed, localItem, card, addonName, href, target, download, onClick, onPreDownload, preDownloadUrl, thumbnail, name, stream.description, progress, external, t]);

    const renderMenu = useCallback(() => (
        <div className={styles['menu']} {...menuProps}>
            {
                stream.description ?
                    <div className={styles['menu-title']}>{stream.description}</div>
                    :
                    null
            }
            <Button
                className={styles['menu-option']}
                title={t('CTX_PLAY')}
                href={href ?? undefined}
                target={target}
                download={download}
                onClick={onMenuPlay}
            >
                <Icon className={styles['menu-icon']} name={'play'} />
                <div className={styles['menu-label']}>{t('CTX_PLAY')}</div>
            </Button>
            {
                externalPlayer?.streaming ?
                    <Button className={styles['menu-option']} title={t('CTX_COPY_STREAM_LINK')} data-link={'streaming'} onClick={onCopy}>
                        <Icon className={styles['menu-icon']} name={'link'} />
                        <div className={styles['menu-label']}>{t('CTX_COPY_STREAM_LINK')}</div>
                    </Button>
                    :
                    null
            }
            {
                externalPlayer?.magnet ?
                    <Button className={styles['menu-option']} title={t('CTX_COPY_MAGNET_LINK')} data-link={'magnet'} onClick={onCopy}>
                        <Icon className={styles['menu-icon']} name={'magnet-link'} />
                        <div className={styles['menu-label']}>{t('CTX_COPY_MAGNET_LINK')}</div>
                    </Button>
                    :
                    null
            }
            {
                localItem?.status === 'completed' ?
                    <Button className={styles['menu-option']} title={'Смотреть Offline (с устройства)'} onClick={onPlayLocal}>
                        <Icon className={styles['menu-icon']} name={'local-import'} />
                        <div className={styles['menu-label']}>Смотреть Offline</div>
                    </Button>
                    :
                    null
            }
            {
                preDownloadUrl && localItem?.status !== 'completed' ?
                    <Button
                        className={styles['menu-option']}
                        title={localItem?.status === 'downloading' ? 'Отменить загрузку' : 'Скачать на устройство'}
                        onClick={onPreDownload}
                    >
                        <Icon className={styles['menu-icon']} name={localItem?.status === 'downloading' ? 'close' : 'download'} />
                        <div className={styles['menu-label']}>
                            {localItem?.status === 'downloading' ? 'Отменить загрузку' : 'Скачать на устройство'}
                        </div>
                    </Button>
                    :
                    null
            }
            {
                localItem?.status === 'completed' || localItem?.status === 'error' ?
                    <Button className={styles['menu-option']} title={'Удалить с устройства'} onClick={onRemoveLocal}>
                        <Icon className={styles['menu-icon']} name={'bin'} />
                        <div className={styles['menu-label']}>Удалить с устройства</div>
                    </Button>
                    :
                    null
            }
            {
                !card && downloadsEnabled && downloadLink && streamingServer.ipcKey !== null ?
                    <Button className={styles['menu-option']} title={t('CTX_DOWNLOAD_VIDEO')} onClick={onDownload}>
                        <Icon className={styles['menu-icon']} name={'download'} />
                        <div className={styles['menu-label']}>{t('CTX_DOWNLOAD_VIDEO')}</div>
                    </Button>
                    :
                    null
            }
            {
                downloadLink ?
                    <Button className={styles['menu-option']} title={t('CTX_COPY_VIDEO_DOWNLOAD_LINK')} data-link={'download'} onClick={onCopy}>
                        <Icon className={styles['menu-icon']} name={'link'} />
                        <div className={styles['menu-label']}>{t('CTX_COPY_VIDEO_DOWNLOAD_LINK')}</div>
                    </Button>
                    :
                    null
            }
        </div>
    ), [menuProps, stream.description, href, target, download, onMenuPlay, externalPlayer, onCopy, card, downloadsEnabled, downloadLink, streamingServer.ipcKey, onDownload, localItem, onPlayLocal, preDownloadUrl, onPreDownload, onRemoveLocal, t]);

    return (
        <Popup
            {...labelProps}
            className={className}
            open={open}
            portal={true}
            onCloseRequest={closeMenu}
            renderLabel={renderLabel}
            renderMenu={renderMenu}
        />
    );
};

export default memo(Stream);
