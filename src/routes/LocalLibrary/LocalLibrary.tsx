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

const LocalLibrary = () => {
    const core = useCore();
    const navigate = useNavigate();
    const toast = useToast();
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const {
        items,
        storageEstimate,
        startDownload,
        retryDownload,
        cancelDownload,
        removeItem,
        importFiles,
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
            if (selectedFilter === 'downloading' && item.status !== 'downloading') return false;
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

    const onToggleUrlForm = useCallback(() => {
        setShowUrlForm((prev) => !prev);
    }, []);

    const onStartUrlDownload = useCallback((event: React.FormEvent) => {
        event.preventDefault();
        const trimmedUrl = urlInput.trim();
        if (!/^https?:\/\/.+/i.test(trimmedUrl)) {
            toast.show({
                type: 'error',
                title: 'Введите корректную HTTP/HTTPS ссылку на видео',
                timeout: 4000,
            });
            return;
        }

        void startDownload({
            url: trimmedUrl,
            title: titleInput.trim() || 'Видео по ссылке',
            subtitle: 'Загрузка по URL',
        });

        setUrlInput('');
        setTitleInput('');
        setShowUrlForm(false);
        toast.show({
            type: 'success',
            title: 'Скачивание на устройство начато',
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
                            <span>Скачать по URL</span>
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
                    </div>
                </div>

                {
                    showUrlForm ?
                        <form className={styles['url-form']} onSubmit={onStartUrlDownload}>
                            <input
                                className={styles['url-input']}
                                type={'url'}
                                placeholder={'https://example.com/video.mp4'}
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
                            <Button className={classNames(styles['action-btn'], styles['primary'])} type={'submit'}>
                                <span>Начать загрузку</span>
                            </Button>
                        </form>
                        :
                        null
                }

                <div className={styles['storage-bar']}>
                    <span>
                        Локальных файлов: {items.length} ({bytes(totalLocalBytes) || '0 B'})
                    </span>
                    {
                        storageEstimate && storageEstimate.quota > 0 ?
                            <span>
                                Хранилище браузера: {bytes(storageEstimate.usage) || '0 B'} / {bytes(storageEstimate.quota) || '0 B'}
                            </span>
                            :
                            null
                    }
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
                                                            : 'Ошибка'
                                                }
                                            </span>
                                        </div>
                                        {
                                            item.subtitle ?
                                                <div className={styles['subtitle']}>{item.subtitle}</div>
                                                :
                                                null
                                        }
                                        {
                                            item.status === 'downloading' ?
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
                                                            item.speedBytesPerSec > 0 ?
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
                                                    </div>
                                                    :
                                                    <div className={styles['error-text']}>{item.error || 'Ошибка загрузки'}</div>
                                        }
                                    </div>
                                    <div className={styles['item-actions']}>
                                        {
                                            item.status === 'completed' ?
                                                <Button
                                                    className={classNames(styles['icon-btn'], styles['play-btn'])}
                                                    title={'Смотреть'}
                                                    onClick={() => void onPlayItem(item)}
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
                                            title={item.status === 'downloading' ? 'Отменить' : 'Удалить'}
                                            onClick={() => void (item.status === 'downloading' ? cancelDownload(item.id) : removeItem(item.id))}
                                        >
                                            <Icon className={styles['icon']} name={item.status === 'downloading' ? 'close' : 'bin'} />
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
