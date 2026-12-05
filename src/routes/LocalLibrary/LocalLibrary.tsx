// Copyright (C) 2017-2026 Smart code 203358507

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import classNames from 'classnames';
import bytes from 'bytes';
import Icon from '@stremio/stremio-icons/react';
import { useCore } from 'stremio/core';
import { withCoreSuspender } from 'stremio/common';
import useToast from 'stremio/common/Toast/useToast';
import { Button, HorizontalScroll, Image, MainNavBars, SearchBar } from 'stremio/components';
import Chip from 'stremio/components/Chips/Chip';
import {
    LocalLibraryItem,
    openLocalItemInPlayer,
    useLocalLibrary,
} from 'stremio/services/LocalLibrary';
import styles from './LocalLibrary.less';

type FilterTab = 'all' | 'completed' | 'downloading';

const FILTER_OPTIONS: { value: FilterTab, label: string }[] = [
    { value: 'all', label: 'Все' },
    { value: 'completed', label: 'Скачанные' },
    { value: 'downloading', label: 'Загружаются' },
];

const GB = 1024 * 1024 * 1024;
const STORAGE_LIMIT_OPTIONS = [
    { value: 0, label: 'Лимит: Без ограничений' },
    { value: 5 * GB, label: 'Лимит: 5 ГБ' },
    { value: 10 * GB, label: 'Лимит: 10 ГБ' },
    { value: 25 * GB, label: 'Лимит: 25 ГБ' },
    { value: 50 * GB, label: 'Лимит: 50 ГБ' },
];

const formatSeconds = (sec: number): string => {
    const total = Math.max(0, Math.floor(sec));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
        return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
};

const LocalLibrary = () => {
    const core = useCore();
    const navigate = useNavigate();
    const toast = useToast();
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const subtitleInputRef = useRef<HTMLInputElement | null>(null);
    const subtitleTargetIdRef = useRef<string | null>(null);

    const {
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
        exportItem,
        clearWatched,
        setMaxStorageBytes,
    } = useLocalLibrary();

    const [selectedFilter, setSelectedFilter] = useState<FilterTab>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [showUrlForm, setShowUrlForm] = useState(false);
    const [urlInput, setUrlInput] = useState('');
    const [titleInput, setTitleInput] = useState('');

    const filteredItems = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return items.filter((item) => {
            if (selectedFilter === 'completed' && item.status !== 'completed') return false;
            if (selectedFilter === 'downloading' && item.status !== 'downloading' && item.status !== 'paused' && item.status !== 'queued') return false;
            if (q.length > 0) {
                const haystack = `${item.title} ${item.subtitle} ${item.fileName}`.toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            return true;
        });
    }, [items, selectedFilter, searchQuery]);

    const totalLocalBytes = useMemo(() => {
        return items.reduce((sum, item) => sum + (item.downloadedBytes || 0), 0);
    }, [items]);

    const watchedCount = useMemo(() => {
        return items.filter((item) => item.status === 'completed' && item.watched).length;
    }, [items]);

    const onFilterSelect = useCallback((value: string) => {
        setSelectedFilter(value as FilterTab);
    }, []);

    const onSearchChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
        setSearchQuery(event.target.value);
    }, []);

    const onSearchSubmit = useCallback(() => {
        // Live filtering via onSearchChange
    }, []);

    const onAddFileClick = useCallback(() => {
        fileInputRef.current?.click();
    }, []);

    const onFilesSelected = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = event.target.files;
        if (!files || files.length === 0) return;

        try {
            const imported = await importFiles(files);
            toast.show({
                type: 'success',
                title: `Добавлено файлов: ${imported.length}`,
                timeout: 4000,
            });
        } catch {
            toast.show({
                type: 'error',
                title: 'Не удалось добавить локальный файл',
                timeout: 4000,
            });
        } finally {
            event.target.value = '';
        }
    }, [importFiles, toast]);

    const onAttachSubtitleClick = useCallback((id: string) => {
        subtitleTargetIdRef.current = id;
        subtitleInputRef.current?.click();
    }, []);

    const onSubtitleFileSelected = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        const targetId = subtitleTargetIdRef.current;
        if (!file || !targetId) {
            event.target.value = '';
            return;
        }
        try {
            await attachSubtitleFile(targetId, file);
            toast.show({
                type: 'success',
                title: `Субтитры «${file.name}» прикреплены`,
                timeout: 3500,
            });
        } catch {
            toast.show({
                type: 'error',
                title: 'Не удалось прикрепить субтитры',
                timeout: 4000,
            });
        } finally {
            subtitleTargetIdRef.current = null;
            event.target.value = '';
        }
    }, [attachSubtitleFile, toast]);

    const onToggleUrlForm = useCallback(() => {
        setShowUrlForm((prev) => !prev);
    }, []);

    const onStartUrlDownload = useCallback((event: React.FormEvent) => {
        event.preventDefault();
        const trimmedUrl = urlInput.trim();
        const isHttp = /^https?:\/\/.+/i.test(trimmedUrl);
        const isMagnet = /^magnet:\?.+/i.test(trimmedUrl);

        if (!isHttp && !isMagnet) {
            toast.show({
                type: 'error',
                title: 'Введите HTTP/HTTPS ссылку на видео или magnet:-ссылку',
                timeout: 4000,
            });
            return;
        }

        const downloadUrl = isMagnet
            ? `/local-torrent-stream?magnet=${encodeURIComponent(trimmedUrl)}`
            : trimmedUrl;

        void startDownload({
            url: downloadUrl,
            title: titleInput.trim() || (isMagnet ? 'Торрент-видео' : 'Видео по ссылке'),
            subtitle: isMagnet ? 'Загрузка торрента' : 'Загрузка по URL',
        });

        setUrlInput('');
        setTitleInput('');
        setShowUrlForm(false);
        toast.show({
            type: 'success',
            title: isMagnet ? 'Подключение к пирам торрента...' : 'Скачивание на устройство начато',
            timeout: 4000,
        });
    }, [urlInput, titleInput, startDownload, toast]);

    const onPlayItem = useCallback(async (item: LocalLibraryItem) => {
        try {
            await openLocalItemInPlayer(item, core.transport, navigate);
        } catch {
            toast.show({
                type: 'error',
                title: 'Не удалось открыть видео',
                timeout: 4000,
            });
        }
    }, [core.transport, navigate, toast]);

    const onExportItem = useCallback(async (item: LocalLibraryItem) => {
        const ok = await exportItem(item.id);
        toast.show({
            type: ok ? 'success' : 'error',
            title: ok ? `Экспорт «${item.fileName}» начат` : 'Не удалось экспортировать файл',
            timeout: 3500,
        });
    }, [exportItem, toast]);

    const onClearWatched = useCallback(async () => {
        const removed = await clearWatched();
        toast.show({
            type: 'info',
            title: removed > 0 ? `Удалено просмотренных: ${removed}` : 'Нет просмотренных файлов',
            timeout: 3500,
        });
    }, [clearWatched, toast]);

    return (
        <MainNavBars className={styles['local-library']} route={'local_library'}>
            <div className={styles['content-wrapper']}>
                <div className={styles['header']}>
                    <HorizontalScroll className={styles['choices']}>
                        {FILTER_OPTIONS.map((option) => (
                            <Chip
                                key={option.value}
                                label={option.label}
                                value={option.value}
                                type={'chip'}
                                active={selectedFilter === option.value}
                                onSelect={onFilterSelect}
                            />
                        ))}
                    </HorizontalScroll>

                    <div className={styles['header-actions']}>
                        <SearchBar
                            className={styles['search-bar']}
                            title={'Поиск в локальной библиотеке'}
                            value={searchQuery}
                            onChange={onSearchChange}
                            onSubmit={onSearchSubmit}
                        />
                        <Button className={styles['action-btn']} onClick={onToggleUrlForm}>
                            <Icon className={styles['btn-icon']} name={'download'} />
                            <span>Скачать URL / Magnet</span>
                        </Button>
                        <Button className={classNames(styles['action-btn'], styles['primary'])} onClick={onAddFileClick}>
                            <Icon className={styles['btn-icon']} name={'local-import'} />
                            <span>Добавить файл</span>
                        </Button>
                        <input
                            ref={fileInputRef}
                            className={styles['hidden-input']}
                            type={'file'}
                            accept={'video/*,.mkv,.mp4,.webm,.avi,.mov'}
                            multiple
                            onChange={onFilesSelected}
                        />
                        <input
                            ref={subtitleInputRef}
                            className={styles['hidden-input']}
                            type={'file'}
                            accept={'.srt,.vtt'}
                            onChange={onSubtitleFileSelected}
                        />
                    </div>
                </div>

                {
                    showUrlForm ?
                        <form className={styles['url-form']} onSubmit={onStartUrlDownload}>
                            <input
                                className={styles['url-input']}
                                type={'text'}
                                placeholder={'https://... или magnet:?xt=urn:btih:...'}
                                value={urlInput}
                                onChange={(e) => setUrlInput(e.target.value)}
                                required
                            />
                            <input
                                className={styles['title-input']}
                                type={'text'}
                                placeholder={'Название (необязательно)'}
                                value={titleInput}
                                onChange={(e) => setTitleInput(e.target.value)}
                            />
                            <Button className={classNames(styles['action-btn'], styles['primary'])} onClick={onStartUrlDownload}>
                                <span>Начать загрузку</span>
                            </Button>
                        </form>
                        :
                        null
                }

                <div className={styles['storage-bar']}>
                    <span>
                        Локальных файлов: {items.length} ({bytes(totalLocalBytes) || '0 B'})
                        {
                            storageEstimate && storageEstimate.quota > 0
                                ? ` · Браузер: ${bytes(storageEstimate.usage) || '0 B'} / ${bytes(storageEstimate.quota) || '0 B'}`
                                : ''
                        }
                    </span>
                    <div className={styles['storage-controls']}>
                        <select
                            className={styles['limit-select']}
                            value={maxStorageBytes}
                            onChange={(e) => setMaxStorageBytes(Number(e.target.value))}
                            title={'Автоматический лимит локальной библиотеки (удаляет старые просмотренные при нехватке места)'}
                        >
                            {STORAGE_LIMIT_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                        </select>
                        {
                            watchedCount > 0 ?
                                <Button className={styles['clear-watched-btn']} onClick={onClearWatched}>
                                    Удалить просмотренное ({watchedCount})
                                </Button>
                                :
                                null
                        }
                    </div>
                </div>

                {
                    filteredItems.length > 0 ?
                        <div className={styles['items-list']}>
                            {filteredItems.map((item) => (
                                <div key={item.id} className={styles['item']}>
                                    <div className={styles['poster-wrap']}>
                                        {
                                            item.poster ?
                                                <Image
                                                    className={styles['poster']}
                                                    src={item.poster}
                                                    alt={item.title}
                                                    renderFallback={() => <Icon className={styles['poster-icon']} name={'local-import'} />}
                                                />
                                                :
                                                <Icon className={styles['poster-icon']} name={'local-import'} />
                                        }
                                    </div>
                                    <div className={styles['details']}>
                                        <div className={styles['title-row']}>
                                            <div className={styles['title']}>{item.title}</div>
                                            <span className={classNames(styles['badge'], styles[item.status])}>
                                                {
                                                    item.status === 'completed'
                                                        ? 'Offline'
                                                        : item.status === 'downloading'
                                                            ? `${item.progress.toFixed(0)}%`
                                                            : item.status === 'paused'
                                                                ? 'Пауза'
                                                                : item.status === 'queued'
                                                                    ? 'В очереди'
                                                                    : 'Ошибка'
                                                }
                                            </span>
                                            {
                                                item.watched ?
                                                    <span className={classNames(styles['badge'], styles['watched'])}>Просмотрено</span>
                                                    :
                                                    null
                                            }
                                        </div>
                                        {
                                            item.subtitle ?
                                                <div className={styles['subtitle']}>{item.subtitle}</div>
                                                :
                                                null
                                        }
                                        {
                                            item.status === 'downloading' || item.status === 'paused' || item.status === 'queued' ?
                                                <>
                                                    <div className={styles['progress-track']}>
                                                        <div
                                                            className={styles['progress-fill']}
                                                            style={{ width: `${Math.min(100, item.progress)}%` }}
                                                        />
                                                    </div>
                                                    <div className={styles['meta-row']}>
                                                        <span>
                                                            {bytes(item.downloadedBytes) || '0 B'}
                                                            {item.totalBytes > 0 ? ` / ${bytes(item.totalBytes)}` : ''}
                                                        </span>
                                                        {
                                                            item.status === 'downloading' && item.speedBytesPerSec > 0 ?
                                                                <span>{bytes(item.speedBytesPerSec)}/s</span>
                                                                :
                                                                null
                                                        }
                                                    </div>
                                                </>
                                                :
                                                item.status === 'completed' ?
                                                    <div className={styles['meta-row']}>
                                                        <span>{bytes(item.totalBytes || item.downloadedBytes) || '0 B'}</span>
                                                        <span>{item.fileName}</span>
                                                        {
                                                            item.lastPositionSec && item.lastPositionSec > 5 ?
                                                                <span>Позиция: {formatSeconds(item.lastPositionSec)}</span>
                                                                :
                                                                null
                                                        }
                                                        {
                                                            item.subtitles && item.subtitles.length > 0 ?
                                                                <span>Субтитры: {item.subtitles.length}</span>
                                                                :
                                                                null
                                                        }
                                                    </div>
                                                    :
                                                    <div className={styles['error-text']}>{item.error || 'Ошибка загрузки'}</div>
                                        }
                                    </div>
                                    <div className={styles['item-actions']}>
                                        {
                                            item.status === 'completed' ?
                                                <>
                                                    <Button
                                                        className={classNames(styles['icon-btn'], styles['play-btn'])}
                                                        title={item.lastPositionSec && item.lastPositionSec > 5 ? 'Продолжить просмотр' : 'Смотреть'}
                                                        onClick={() => void onPlayItem(item)}
                                                    >
                                                        <Icon className={styles['icon']} name={'play'} />
                                                    </Button>
                                                    <Button
                                                        className={styles['icon-btn']}
                                                        title={'Прикрепить субтитры (.srt / .vtt)'}
                                                        onClick={() => onAttachSubtitleClick(item.id)}
                                                    >
                                                        <Icon className={styles['icon']} name={'subtitles'} />
                                                    </Button>
                                                    <Button
                                                        className={styles['icon-btn']}
                                                        title={'Сохранить файл на диск'}
                                                        onClick={() => void onExportItem(item)}
                                                    >
                                                        <Icon className={styles['icon']} name={'download'} />
                                                    </Button>
                                                </>
                                                :
                                                null
                                        }
                                        {
                                            item.status === 'downloading' || item.status === 'queued' ?
                                                <Button
                                                    className={styles['icon-btn']}
                                                    title={'Пауза'}
                                                    onClick={() => void pauseDownload(item.id)}
                                                >
                                                    <Icon className={styles['icon']} name={'pause'} />
                                                </Button>
                                                :
                                                null
                                        }
                                        {
                                            item.status === 'paused' && item.sourceUrl ?
                                                <Button
                                                    className={styles['icon-btn']}
                                                    title={'Продолжить загрузку'}
                                                    onClick={() => void resumeDownload(item.id)}
                                                >
                                                    <Icon className={styles['icon']} name={'play'} />
                                                </Button>
                                                :
                                                null
                                        }
                                        {
                                            item.status === 'error' && item.sourceUrl ?
                                                <Button
                                                    className={styles['icon-btn']}
                                                    title={'Повторить загрузку'}
                                                    onClick={() => void retryDownload(item.id)}
                                                >
                                                    <Icon className={styles['icon']} name={'download'} />
                                                </Button>
                                                :
                                                null
                                        }
                                        <Button
                                            className={styles['icon-btn']}
                                            title={item.status === 'downloading' || item.status === 'queued' ? 'Отменить' : 'Удалить'}
                                            onClick={() => void (item.status === 'downloading' || item.status === 'queued' ? cancelDownload(item.id) : removeItem(item.id))}
                                        >
                                            <Icon className={styles['icon']} name={item.status === 'downloading' || item.status === 'queued' ? 'close' : 'bin'} />
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                        :
                        <div className={styles['empty-state']}>
                            <Icon className={styles['empty-icon']} name={'local-import'} />
                            <div className={styles['empty-title']}>Локальная библиотека пуста</div>
                            <div className={styles['empty-desc']}>
                                Нажмите «Скачать на устройство» на любом фильме или серии в списке потоков, либо добавьте видеофайл с устройства.
                            </div>
                        </div>
                }
            </div>
        </MainNavBars>
    );
};

export default withCoreSuspender(LocalLibrary);
