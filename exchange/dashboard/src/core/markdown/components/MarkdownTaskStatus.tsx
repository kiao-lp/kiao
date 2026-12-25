import { CheckCircleOutlined, ExclamationCircleOutlined, MinusCircleOutlined } from '@ant-design/icons';
import type { Root } from 'mdast';
import type { Components } from 'react-markdown';
import type { VFile } from 'vfile';
import { SOURCE_LINE_ATTRIBUTE } from '../lib/rehypeSourceLine';

const presentation = {
    done: { label: 'Done', Icon: CheckCircleOutlined },
    blocked: { label: 'Blocked', Icon: MinusCircleOutlined },
    error: { label: 'Error', Icon: ExclamationCircleOutlined },
};

type TaskStatus = keyof typeof presentation;

const isTaskStatus = (value: unknown): value is TaskStatus =>
    typeof value === 'string' && Object.hasOwn(presentation, value);

export const remarkTaskStatus = () => (tree: Root, file: VFile): void => {
    const source = String(file);
    for (const block of tree.children) {
        if (block.type !== 'code' || block.lang !== 'task-status' || block.meta) continue;
        const status = block.value.trim().toLowerCase();
        const start = block.position?.start.offset;
        const end = block.position?.end.offset;
        if (!isTaskStatus(status) || start === undefined || end === undefined) continue;
        // CommonMark also parses an unclosed fence as code while a reply is arriving.
        if (!/(?:`{3,}|~{3,})[ \t]*$/.test(source.slice(start, end))) continue;
        block.data = { ...block.data, hProperties: { ...block.data?.hProperties, 'data-task-status': status } };
    }
};

export const renderTaskStatusPre: NonNullable<Components['pre']> = ({ node, children, ...props }) => {
    const code = node?.children[0];
    const status = code?.type === 'element' && code.tagName === 'code' ? code.properties.dataTaskStatus : undefined;
    if (!isTaskStatus(status)) return <pre {...props}>{children}</pre>;

    const { label, Icon } = presentation[status];
    return (
        <div className="markdown-task-status" data-status={status} data-source-line={node?.properties[SOURCE_LINE_ATTRIBUTE]}>
            <Icon aria-hidden="true" />
            {label}
        </div>
    );
};
