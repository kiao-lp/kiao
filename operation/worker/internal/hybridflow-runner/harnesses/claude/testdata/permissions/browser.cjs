// Exercise the actual worker-provided stdio server and credential, with no model or external account.
const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { createInterface } = require('node:readline');

module.exports = async function guide(prompt) {
    const config = process.argv[process.argv.indexOf('--mcp-config') + 1];
    const server = JSON.parse(readFileSync(config, 'utf8')).mcpServers['kiao-dashboard'];
    const child = spawn(server.command, server.args, {
        env: { ...process.env, ...server.env, KIAO_MCP_ACCESS_TOKEN: process.env.KIAO_MCP_TURN_TOKEN },
        stdio: ['pipe', 'pipe', 'inherit'],
    });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    const send = frame => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
    async function request(method, params) {
        send({ id: ++id, method, params });
        for (;;) {
            const { value, done } = await lines.next();
            if (done) throw new Error('Dashboard MCP exited before replying.');
            const response = JSON.parse(value);
            if (response.id !== id) continue;
            if (response.error) throw new Error(response.error.message);
            return response.result;
        }
    }
    async function act(action, args = {}) {
        const reply = await request('tools/call', { name: 'dashboard', arguments: { action, ...args } });
        const text = reply.content[0].text;
        if (reply.isError) throw new Error(text);
        return text;
    }
    async function find(role, name) {
        const { controls } = JSON.parse(await act('observe'));
        const control = controls.find(item => item.role === role && item.name === name);
        if (!control) throw new Error('Missing control ' + name + ' in ' + JSON.stringify(controls.map(c => c.name)));
        return control.id;
    }
    try {
        await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } });
        send({ method: 'notifications/initialized', params: {} });
        const tools = await find('button', 'Tools');
        if (prompt.includes('fixture:browser-manual')) {
            const result = await act('click', { target: tools, message: 'Try opening Tools yourself.' });
            if (!result.includes('User acted')) throw new Error('Expected a manual gesture.');
            return 'You opened Tools.';
        }
        if (prompt.includes('fixture:browser-cancel')) {
            try { await act('click', { target: tools }); }
            catch (error) { if (error.message.includes('ended')) return 'Sharing stopped.'; throw error; }
            throw new Error('Expected sharing to stop without clicking.');
        }
        await act('point', { target: tools, message: 'Open file search from Tools or use its shortcut.' });
        await act('waitForUser', { message: 'Press Ctrl+Shift+F to open file search.' });
        const field = await find('textbox', 'Search');
        await act('type', { target: field, text: 'alpha beta', message: 'Look for both words.' });
        const submit = await find('button', 'Search');
        await act('click', { target: submit, message: 'Show the matching files.' });
        await act('explain', { message: 'The results show each matching line.' });
        return 'Search demonstrated.';
    } finally {
        child.stdin.end();
    }
};
