import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dropdown } from 'antd';
import { ExportOutlined } from '@ant-design/icons';
import { IconButton, message, useWorkerClient } from '@kiao-dashboard-core';
import type { LinkedConversationTask } from 'kiao-worker';
import { boardUrl } from '../boardRoute';

export function ChatOpenTask({ conversationId }: { conversationId: string }) {
    const worker = useWorkerClient();
    const navigate = useNavigate();
    const request = useRef<AbortController | null>(null);
    const [loading, setLoading] = useState(false);
    const [choices, setChoices] = useState<LinkedConversationTask[]>([]);
    const menuOpen = choices.length > 0;

    useEffect(() => () => request.current?.abort(), []);

    const openTask = async () => {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        setLoading(true);
        try {
            const tasks = await worker.getConversationTasks(conversationId, signal);
            if (signal.aborted) return;
            const [task] = tasks;
            if (!task) void message.info('This conversation has no linked task.');
            else if (tasks.length === 1) navigate(boardUrl(task.board, task.flowNodeId));
            else setChoices(tasks);
        } catch {
            if (!signal.aborted) void message.error('Could not load the linked tasks. Select Open task to retry.');
        } finally {
            request.current = null;
            if (!signal.aborted) setLoading(false);
        }
    };

    return <Dropdown trigger={['click']} placement="bottomRight" autoFocus open={menuOpen}
        onOpenChange={open => { if (open) void openTask(); else setChoices([]); }}
        menu={{ items: choices.map(({ flowNodeId, board, title }) => ({
            key: flowNodeId,
            label: `${title || flowNodeId} · ${board}`,
            icon: <ExportOutlined aria-hidden />,
            onClick: () => navigate(boardUrl(board, flowNodeId)),
        })) }}>
        <IconButton label="Open task" tooltip icon={<ExportOutlined aria-hidden />}
            aria-haspopup="menu" aria-expanded={menuOpen} aria-busy={loading} loading={loading} />
    </Dropdown>;
}
