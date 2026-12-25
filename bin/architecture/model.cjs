const { join } = require('node:path');
const Ajv = require('ajv');

const ajv = new Ajv({ allErrors: true });
const validate = ajv.compile(require('./definition.schema.json'));

function definition(inventory, read, gap) {
    const elements = [], rules = [], runtime = [], assemblies = [];
    const byId = new Map();
    const ids = new Set();
    const register = id => {
        if (ids.has(id)) throw new Error('Duplicate architecture ID: ' + id);
        ids.add(id);
    };
    const add = element => {
        register(element.id);
        elements.push(element);
        byId.set(element.id, element);
    };
    for (const layer of inventory.layers) {
        const file = join(layer, 'architecture.json');
        const data = JSON.parse(read(file));
        if (!validate(data)) throw new Error(file + ': ' + ajv.errorsText(validate.errors));
        if (assemblies.some(a => a.id === data.id)) throw new Error('Duplicate assembly ID: ' + data.id);
        assemblies.push({ id: data.id, definition: file });
        for (const e of data.elements) add({ ...e, root: e.root && join(layer, e.root) });
        for (const rule of data.rules) {
            register(rule.id);
            rules.push(rule);
        }
        for (const call of data.runtime) {
            register(call.id);
            runtime.push({ ...call, manifest: call.manifest && join(layer, call.manifest) });
        }
    }

    const dashboard = byId.get('dashboard').root;
    const plugins = join(dashboard, 'src/plugins');
    const sources = new Set(inventory.sources);
    function plugin(entry, root) {
        if (!entry?.id || !entry.description || /[/\\:%?#\x00-\x1f]|[. ]$/.test(entry.id)) {
            throw new Error('Invalid plugin metadata in ' + root);
        }
        if (!sources.has(join(root, 'index.tsx'))) gap('no-entry', root, 'Missing plugin index.tsx');
        add({ id: 'plugin.' + entry.id, parent: 'dashboard', kind: 'plugin', root, description: entry.description });
    }
    for (const entry of JSON.parse(read(join(plugins, 'catalogue.json')))) plugin(entry, join(plugins, entry.id));
    for (const dir of inventory.plugins) plugin(JSON.parse(read(join(dir, 'package.json'))).kiaoPlugin, dir);

    const requireId = id => {
        if (!byId.has(id)) throw new Error('Unknown architecture element: ' + id);
    };
    for (const e of elements) {
        if (e.parent) requireId(e.parent);
        if (e.parent ? byId.get(e.parent).kind !== 'container' : e.kind === 'component') {
            throw new Error('Invalid container for ' + e.id);
        }
    }
    for (const rule of rules) {
        if (rule.within) requireId(rule.within);
        if (!rule.from.length) throw new Error('Missing source in ' + rule.id);
        for (const selector of [...rule.from, ...(rule.only || rule.deny || rule.allow)]) {
            if (!['@plugin', '@library', '@container', '@other-container'].includes(selector)) {
                requireId(selector.replace(/^=/, ''));
            }
        }
    }
    for (const call of runtime) {
        requireId(call.from);
        requireId(call.to);
    }
    const roots = elements.filter(e => e.root).sort((a, b) => b.root.length - a.root.length);
    const owns = (element, file) => file === element.root || file.startsWith(element.root + '/');
    function owner(file) {
        const found = roots.filter(e => owns(e, file));
        const first = found[0];
        if (!first || (file.startsWith(plugins + '/') && first.kind !== 'plugin')) {
            gap('orphan', file, 'No declared owner');
        } else if (found.slice(1).some(e => e.id !== first.parent)) {
            gap('overlap', file, found.map(e => e.id).join(', '));
        } else return first.id;
    }
    return { elements, rules, runtime, assemblies, owner, byId };
}

// A closed scope and an explicit denial take precedence over broader permissions.
function classify(model, source, target) {
    const from = model.byId.get(source), to = model.byId.get(target);
    const top = e => model.byId.get(e.parent) || e;
    function matches(e, selector) {
        if (selector === '@other-container') return top(e).kind === 'container' && top(from) !== top(e);
        if (selector.startsWith('@')) return [e.kind, top(e).kind].includes(selector.slice(1));
        return e.id === selector || e.parent === selector || '=' + e.id === selector;
    }
    let permission;
    for (const r of model.rules) {
        if (!r.from.some(s => matches(from, s)) || (r.within && !matches(to, r.within))) continue;
        const included = (r.only || r.allow || r.deny).some(s => matches(to, s));
        if ((r.only && !included) || (r.deny && included)) return { status: 'forbidden', rule: r.id };
        if (!r.deny && included) permission ??= r.id;
    }
    return permission ? { status: 'allowed', rule: permission } : { status: 'review' };
}

module.exports = { definition, classify };
