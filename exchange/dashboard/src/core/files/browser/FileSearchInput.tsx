import React, { useId } from 'react';
import { theme, type InputRef } from 'antd';
import { Tooltip } from '../../ui-foundation/feedback/Tooltip';
import { IconButton } from '../../ui-foundation/toolbar/IconButton';
import { VoiceInput } from '../../ui-foundation/voice-input';
import { CloseCircleOutlined, SearchOutlined, QuestionCircleOutlined, ExclamationCircleOutlined } from '@ant-design/icons';

export type FileSearchInputProps = {
    query: string;
    onChange: (value: string) => void;
    inputRef?: React.RefObject<InputRef | null>;
    busy?: boolean;
    /** What the server refused about the last query — an uncompilable /regex/, or an all-negative query. */
    error?: string | null;
};

// Query language: `searchquery.go` and `/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/search-indexes.md`. No i18n; copy is a literal.
export const SYNTAX_HELP = 'Combine words. Use "exact text", /regex/i, or -exclusions to search names and content.';

export const FileSearchInput: React.FC<FileSearchInputProps> = ({
    query, onChange, inputRef, busy, error,
}) => {
    const { token } = theme.useToken();
    const errorId = useId();

    return (
        <div className="kiao-form-stack">
            <VoiceInput
                ref={inputRef}
                aria-label="Search"
                aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined}
                placeholder="Search"
                value={query}
                onChange={e => onChange(e.target.value)}
                readOnly={busy}
                size="small"
                status={error ? 'error' : undefined}
                prefix={<SearchOutlined aria-hidden style={{ color: token.colorTextDescription }} />}
                suffix={<>
                    {!!query && !busy && <IconButton
                        label="Clear search"
                        tooltip
                        icon={<CloseCircleOutlined aria-hidden />}
                        style={{ width: 20, height: 20 }}
                        onClick={() => {
                            onChange('');
                            inputRef?.current?.focus();
                        }}
                    />}
                    {error ? <ExclamationCircleOutlined
                        aria-hidden
                        data-testid="search-error-icon"
                        style={{ color: token.colorError }}
                    /> : (
                        <Tooltip title={<><strong>Search syntax</strong>{': '}{SYNTAX_HELP}</>}
                            trigger={['hover', 'focus']} styles={{ root: { maxWidth: 440 } }}>
                            <QuestionCircleOutlined
                                aria-label="Search syntax"
                                tabIndex={0}
                                data-testid="search-help-icon"
                                style={{ color: token.colorTextDescription, cursor: 'help' }}
                            />
                        </Tooltip>
                    )}
                </>}
            />
            {error && <span id={errorId} role="alert" style={{ color: token.colorError }}>{error}</span>}
        </div>
    );
};
