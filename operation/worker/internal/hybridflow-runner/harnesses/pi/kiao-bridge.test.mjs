import kiaoBridge from './kiao-bridge.ts';

const event = { toolName: 'write', input: { path: 'draft.md' }, toolCallId: 'tool-1' };

function toolHandler() {
    const on = vi.fn();
    kiaoBridge({ on });
    expect(on).toHaveBeenCalledExactlyOnceWith('tool_call', expect.any(Function));
    return on.mock.calls[0][1];
}

afterEach(() => vi.unstubAllEnvs());

test.each([true, false])('passes the tool identity to Pi and honors approval %s', async allowed => {
    vi.stubEnv('KIAO_PI_PERMISSION_MODE', undefined);
    const confirm = vi.fn().mockResolvedValue(allowed);
    const result = await toolHandler()(event, { ui: { confirm } });
    expect(confirm).toHaveBeenCalledExactlyOnceWith('kiao.permission', JSON.stringify({
        tool: event.toolName, input: event.input, toolUseId: event.toolCallId,
    }));
    expect(result).toEqual(allowed ? undefined : { block: true, reason: 'The user declined this tool call.' });
});

test('bypass mode runs without a confirmation dialog', async () => {
    vi.stubEnv('KIAO_PI_PERMISSION_MODE', 'bypassPermissions');
    expect(await toolHandler()(event, {})).toBeUndefined();
});
