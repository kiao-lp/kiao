import React from 'react';
import { Button, Flex } from 'antd';
import {
    CaretRightOutlined, FastBackwardOutlined, FastForwardOutlined, PauseOutlined, ScissorOutlined,
    StepBackwardOutlined, StepForwardOutlined,
} from '@ant-design/icons';
import { IconButton, useCentralStack, useEmbeddedDocument, useToolBars, Tooltip } from '@kiao-dashboard-core';
import { SEGMENTS_TAB_ID } from './constants';
import { useMovieEdit, type MovieEditValue } from './MovieEdit-ctx';
import { formatTime } from './segments';
import styles from './MovieEdit.module.css';

/** What a key-image button says, which a disabled one has to say for itself. */
const keyTitle = (movie: MovieEditValue, label: string): string => {
    if (movie.timelineStatus === 'loading') return `${label} — reading where the key images are…`;
    if (!movie.hasKeys) return `${label} — this file does not list its key images`;
    return label;
};

/** The transport, in the banner as every document's controls are: the play button between the steps —. */
export const TransportControls: React.FC<{ segmentsPanel: React.ReactNode }> = ({ segmentsPanel }) => {
    const movie = useMovieEdit();
    const embedded = useEmbeddedDocument();
    const { push } = useCentralStack();
    const { showTab } = useToolBars();
    const { audio, can, paused, selected } = movie;
    const canMark = !!selected && !movie.loading && !movie.invalid;
    const openSegments = () => {
        if (embedded) push({ id: SEGMENTS_TAB_ID, title: 'Segments', content: segmentsPanel });
        else showTab(SEGMENTS_TAB_ID);
    };

    return (
        <Flex align="center" gap={4} className={`movie-edit-controls ${styles.controls}`}>
            {!audio && <>
                <IconButton
                    label="Previous key image"
                    tooltip={keyTitle(movie, 'Previous key image (Shift+←)')}
                    type="default"
                    icon={<FastBackwardOutlined />}
                    disabled={!can.previousKey}
                    onClick={() => movie.stepKeyImage(-1)}
                />
                <IconButton
                    label="Previous image"
                    type="default"
                    icon={<StepBackwardOutlined />}
                    disabled={!can.previousImage}
                    onClick={() => movie.stepImage(-1)}
                />
            </>}
            <IconButton
                label={paused ? 'Play' : 'Pause'}
                type="default"
                icon={paused ? <CaretRightOutlined /> : <PauseOutlined />}
                onClick={movie.togglePlay}
            />
            {!audio && <>
                <IconButton
                    label="Next image"
                    type="default"
                    icon={<StepForwardOutlined />}
                    disabled={!can.nextImage}
                    onClick={() => movie.stepImage(1)}
                />
                <IconButton
                    label="Next key image"
                    tooltip={keyTitle(movie, 'Next key image (Shift+→)')}
                    type="default"
                    icon={<FastForwardOutlined />}
                    disabled={!can.nextKey}
                    onClick={() => movie.stepKeyImage(1)}
                />
            </>}
            <span aria-label="Playback position"
                className={`${styles.time} ${styles.readout}`}
                data-testid="movie-time"
            >
                {formatTime(movie.time * 1000)}
            </span>
            <div className={styles.separator} />
            <Button
                size="small"
                disabled={!canMark}
                onClick={movie.setStart}
                aria-label="Set start"
            >
                Start
            </Button>
            <Button
                size="small"
                disabled={!canMark}
                onClick={movie.setEnd}
                aria-label="Set end"
            >
                End
            </Button>
            <Tooltip title={<><strong>Open Segments</strong>: Start and End update this segment.</>} trigger={['hover', 'focus']}>
                <Button
                    size="small"
                    type="text"
                    icon={<ScissorOutlined />}
                    className={styles.current}
                    onClick={openSegments}
                    data-testid="movie-segment"
                >
                    {selected ? selected.name || 'Unnamed segment' : 'No segment'}
                </Button>
            </Tooltip>
        </Flex>
    );
};
