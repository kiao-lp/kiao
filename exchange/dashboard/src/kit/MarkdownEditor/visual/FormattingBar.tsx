import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button, Dropdown, Input, Modal, theme } from 'antd';
import {
    BoldOutlined, CodeOutlined, DownOutlined, ItalicOutlined, LinkOutlined, OrderedListOutlined,
    RedoOutlined, StrikethroughOutlined, TableOutlined, UndoOutlined, UnorderedListOutlined,
} from '@ant-design/icons';
import { editorViewCtx, type Editor } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import {
    removeLinkCommand, setLinkCommand, toggleBlockquoteCommand, toggleBulletListCommand,
    toggleEmphasisCommand, toggleInlineCodeCommand, toggleOrderedListCommand, toggleStrongCommand,
    wrapInHeadingCommand,
} from '@milkdown/kit/preset/commonmark';
import { getGfmFormat, insertTableCommand, toggleStrikethroughCommand } from '@milkdown/kit/preset/gfm';
import { redoCommand, undoCommand } from '@milkdown/kit/plugin/history';
import { closeHistory, redoDepth, undoDepth } from '@milkdown/kit/prose/history';
import type { EditorState } from '@milkdown/kit/prose/state';
import { callCommand } from '@milkdown/kit/utils';
import { IconButton, Tooltip } from '@kiao-dashboard-core';

const styles = ['Paragraph', ...Array.from({ length: 6 }, (_, index) => `Heading ${index + 1}`)];
type Command = (ctx: Ctx) => boolean;

export function FormattingBar({ editor, state }: { editor: Editor; state: EditorState }) {
    const view = editor.ctx.get(editorViewCtx);
    const format = getGfmFormat(editor.ctx, state);
    const level = format.headingLevel ?? 0;
    const [address, setAddress] = useState<string | null>(null);
    const [invalid, setInvalid] = useState(false);
    const errorId = useId();
    const { token } = theme.useToken();

    const separateEdit = (command: Command) => {
        view.dispatch(closeHistory(view.state.tr));
        const applied = editor.action(command);
        view.dispatch(closeHistory(view.state.tr));
        return applied;
    };
    const run = (command: Command) => {
        separateEdit(command);
        view.focus();
    };
    const button = (label: string, icon: ReactNode, command: Command, pressed?: boolean, disabled = false) => (
        <IconButton label={label} tooltip icon={icon} aria-pressed={pressed} disabled={disabled}
            type={pressed ? 'primary' : 'text'} onMouseDown={event => event.preventDefault()} onClick={() => run(command)} />
    );

    const openLink = () => {
        setInvalid(false);
        setAddress(format.link?.href ?? '');
    };
    useEffect(() => {
        const shortcut = (event: KeyboardEvent) => {
            if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            openLink();
        };
        view.dom.addEventListener('keydown', shortcut);
        return () => view.dom.removeEventListener('keydown', shortcut);
    }, [view, format.link?.href]);

    const applyLink = () => {
        if (separateEdit(callCommand(setLinkCommand.key, { href: address?.trim() ?? '' }))) setAddress(null);
        else setInvalid(true);
    };

    return (
        <div className="markdown-formatting" role="group" aria-label="Text formatting">
            <Dropdown trigger={['click']} autoFocus menu={{
                selectable: true,
                selectedKeys: [String(level)],
                items: styles.map((label, index) => ({ key: String(index), label })),
                onClick: ({ key }) => run(callCommand(wrapInHeadingCommand.key, Number(key))),
            }}>
                <Button type="text" size="small" aria-label="Paragraph style" aria-haspopup="menu">
                    {styles[level]} <DownOutlined />
                </Button>
            </Dropdown>
            {button('Bold', <BoldOutlined />, callCommand(toggleStrongCommand.key), format.strong)}
            {button('Italic', <ItalicOutlined />, callCommand(toggleEmphasisCommand.key), format.emphasis)}
            {button('Strikethrough', <StrikethroughOutlined />, callCommand(toggleStrikethroughCommand.key), format.strikethrough)}
            {button('Inline code', <CodeOutlined />, callCommand(toggleInlineCodeCommand.key), format.inlineCode)}
            <IconButton label="Link" tooltip icon={<LinkOutlined />} aria-pressed={!!format.link}
                type={format.link ? 'primary' : 'text'} aria-haspopup="dialog"
                onMouseDown={event => event.preventDefault()} onClick={openLink} />
            {button('Bulleted list', <UnorderedListOutlined />, callCommand(toggleBulletListCommand.key), format.list === 'bullet')}
            {button('Numbered list', <OrderedListOutlined />, callCommand(toggleOrderedListCommand.key), format.list === 'ordered')}
            {button('Block quote', <span aria-hidden="true">❝</span>, callCommand(toggleBlockquoteCommand.key), format.blockquote)}
            {button('Insert table', <TableOutlined />, callCommand(insertTableCommand.key))}
            {button('Undo', <UndoOutlined />, callCommand(undoCommand.key), undefined, !undoDepth(state))}
            {button('Redo', <RedoOutlined />, callCommand(redoCommand.key), undefined, !redoDepth(state))}
            <Modal open={address !== null} title={format.link ? 'Edit link' : 'Insert link'} width={440}
                destroyOnHidden okText="Apply" onOk={applyLink} onCancel={() => setAddress(null)}
                afterClose={() => view.focus()}
                footer={(_, { OkBtn, CancelBtn }) => <>
                    {format.link && <Button onClick={() => {
                        separateEdit(callCommand(removeLinkCommand.key));
                        setAddress(null);
                    }}>Remove link</Button>}
                    <CancelBtn /><OkBtn />
                </>}>
                <Tooltip title={<><strong>Link address</strong>: Enter a web address or a document path.
                    {' '}<span aria-hidden="true" style={{ color: token.colorError }}>*</span></>} trigger={['hover', 'focus']}>
                    <Input autoFocus required aria-label="Link address" placeholder="Link address" value={address ?? ''}
                        onChange={event => { setAddress(event.target.value); setInvalid(false); }}
                        onPressEnter={applyLink} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} />
                </Tooltip>
                {invalid && <div id={errorId} role="alert" style={{ color: token.colorError }}>
                    Use a valid address and select text outside a code block.
                </div>}
            </Modal>
        </div>
    );
}
