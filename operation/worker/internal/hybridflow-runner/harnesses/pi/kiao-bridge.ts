export default function kiaoBridge(pi) {
    pi.on('tool_call', async (event, ctx) => {
        if (process.env.KIAO_PI_PERMISSION_MODE === 'bypassPermissions') return;
        const allowed = await ctx.ui.confirm('kiao.permission', JSON.stringify({
            tool: event.toolName, input: event.input, toolUseId: event.toolCallId,
        }));
        if (!allowed) return { block: true, reason: 'The user declined this tool call.' };
    });
}
