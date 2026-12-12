import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

async function checkScope() {
    const token = process.env.KIAO_MCP_ACCESS_TOKEN;
    if (!token?.startsWith('kiao-isolated.')) throw new Error('missing scoped credential');
    const api = (path, options = {}) => fetch(process.env.WORKER_URL + path, {
        headers: { Authorization: 'Bearer ' + token }, ...options,
    });
    const update = path => {
        const form = new FormData();
        form.append('file', new Blob(['updated']), 'witness');
        return api('/update?path=' + encodeURIComponent(path), { method: 'PUT', body: form });
    };
    const source = await api('/getFile?path=source');
    if (source.status !== 200 || await source.text() !== 'granted') throw new Error('could not read the task folder');
    const results = [
        (await update('from-mcp')).status,
        (await update('../docs/source')).status,
        (await api('/getFile?path=escape')).status,
        (await api('/getFile?path=private/source')).status,
        (await api('/hybridflow-runner/chain-runs/play', { method: 'POST' })).status,
        (await api('/credentials/CODEX_RESPONSES_KEY')).status,
        (await api('/getFile?path=source', { headers: {} })).status,
    ];
    if (results.join() !== '204,403,403,404,403,403,401') throw new Error('file scope: ' + results);
    if (!readFileSync('/run/kiao/agent/.agents/skills/proof/SKILL.md','utf8').includes('Profile skill')) {
        throw new Error('missing published skill');
    }
    writeFileSync('/workspace/review/mcp-uid', String(process.getuid()));
    return 'scoped MCP and published skill verified';
}

for await (const line of createInterface({ input: process.stdin })) {
    const { id, method } = JSON.parse(line);
    if (id === undefined) continue;
    let result = {};
    if (method === 'initialize') result = {
        protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'proof', version: '1' },
    };
    if (method === 'tools/list') result = { tools: [{ name: 'check', description: 'Verify profile access',
        inputSchema: { type: 'object', properties: {} } }] };
    if (method === 'tools/call') result = { content: [{ type: 'text', text: await checkScope() }] };
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}
