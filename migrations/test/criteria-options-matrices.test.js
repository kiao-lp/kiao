const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const script = path.join(__dirname, '..', 'V020__criteria-options-matrices.js');
const legacy = {
    title: 'Tools',
    features: [{ id: 'import', label: 'Import', description: 'Import files' }],
    options: [{ id: 'one', label: 'One', support: { import: { level: 'configuration', comment: 'Use settings.' } } }],
};
const profiles = [
    { id: 'starter', label: 'Starter', description: 'First release', weights: { import: 'could' } },
    { id: 'editor', label: 'Editor', weights: { import: 'must' } },
];

function store(t, files) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kiao-cropt-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const [name, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(root, name), typeof content === 'string' ? content : JSON.stringify(content));
    }
    return root;
}

const run = (root) => execFileSync(process.execPath, [script, root], { cwd: root, encoding: 'utf8' });
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');

test('converts each profile, updates DCMS links and leaves converted output byte-identical on retry', (t) => {
    const root = store(t, {
        '.kiao-files': '',
        'Team tools.fmat.json': { ...legacy, requirements: profiles },
        'Guide.md': '[Tools](/Team%20tools.fmat.json)\n',
        'links.json': '{"value":"/Team tools.fmat.json"}\n',
    });
    assert.match(run(root), /converted 1 source\(s\) to 2 document\(s\)/);
    const main = read(root, 'Team tools.cropt.json');
    assert.deepEqual(JSON.parse(main), {
        title: legacy.title,
        criteria: legacy.features,
        options: [{ id: 'one', label: 'One', assessments: legacy.options[0].support }],
        requirements: { id: 'starter', label: 'Starter', description: 'First release', levels: { import: 'could' } },
    });
    const extra = read(root, 'Team tools (editor).cropt.json');
    assert.deepEqual(JSON.parse(extra).requirements, { id: 'editor', label: 'Editor', levels: { import: 'must' } });
    assert.equal(read(root, 'Guide.md'), '[Tools](/Team%20tools.cropt.json)\n');
    assert.equal(read(root, 'links.json'), '{"value":"/Team tools.cropt.json"}\n');
    assert.equal(fs.existsSync(path.join(root, 'Team tools.fmat.json')), false);

    // An interruption may occur after the primary output is written but before its siblings.
    fs.unlinkSync(path.join(root, 'Team tools (editor).cropt.json'));
    fs.writeFileSync(path.join(root, 'Team tools.fmat.json'), JSON.stringify({ ...legacy, requirements: profiles }));
    assert.match(run(root), /converted 1 source\(s\) to 2 document\(s\)/);
    assert.match(run(root), /converted 0 source\(s\) to 0 document\(s\)/);
    assert.equal(read(root, 'Team tools.cropt.json'), main);
    assert.equal(read(root, 'Team tools (editor).cropt.json'), extra);
});

test('handles the single-profile and implicit forms and preserves occupied or excluded paths', (t) => {
    const blocked = { ...legacy, requirements: profiles };
    const root = store(t, {
        '.kiao-files': 'ignored.fmat.json\n',
        'one.fmat.json': { ...legacy, requirements: profiles[0] },
        'default.fmat.json': legacy,
        'blocked.fmat.json': blocked,
        'blocked (editor).cropt.json': '{"other":"keep"}',
        'invalid.fmat.json': '{bad json}',
        'ignored.fmat.json': legacy,
        'guide.md': '[Blocked](/blocked.fmat.json)\n',
    });
    assert.match(run(root), /converted 2 source\(s\) to 2 document\(s\)/);
    assert.deepEqual(JSON.parse(read(root, 'one.cropt.json')).requirements.levels, { import: 'could' });
    assert.equal('requirements' in JSON.parse(read(root, 'default.cropt.json')), false);
    assert.equal(read(root, 'blocked (editor).cropt.json'), '{"other":"keep"}');
    assert.equal(read(root, 'blocked.fmat.json'), JSON.stringify(blocked));
    assert.equal(read(root, 'invalid.fmat.json'), '{bad json}');
    assert.equal(read(root, 'ignored.fmat.json'), JSON.stringify(legacy));
    assert.equal(read(root, 'guide.md'), '[Blocked](/blocked.fmat.json)\n');
    assert.equal(fs.existsSync(path.join(root, 'blocked.cropt.json')), false);
});
