const { execFileSync } = require('node:child_process');
const { dirname, join } = require('node:path');
const { isBuiltin } = require('node:module');
const ts = require('typescript');

const go = execFileSync(join(__dirname, '../find-go.sh'), [], { encoding: 'utf8' }).trim();
function runGo(args, cwd, input) {
    const env = { ...process.env, GOWORK: 'off', GOTOOLCHAIN: 'local' };
    delete env.GOROOT;
    return execFileSync(go, args, { cwd, env, input, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
}

function goImports(ctx, files) {
    const { inventory, gap, exclude, unit, link, routes } = ctx;
    const modules = inventory.modules.map(file => {
        const root = dirname(file);
        const name = JSON.parse(runGo(['mod', 'edit', '-json'], join(inventory.root, root))).Module.Path;
        return { name, root };
    }).sort((a, b) => b.root.length - a.root.length);
    const output = runGo(['run', join(__dirname, 'go-imports.go')], inventory.root, JSON.stringify(files));
    const facts = output.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    const packages = new Map();
    for (const { File: file, Kind: kind, Value: value } of facts) {
        if (kind === 'excluded') exclude(file, value);
        if (kind === 'error') gap('parse', file, value);
        if (kind !== 'package') continue;
        const mod = modules.find(m => file.startsWith(m.root + '/'));
        if (!mod) { gap('no-module', file, 'Go source outside inventoried modules'); continue; }
        const id = join(mod.name, dirname(file).slice(mod.root.length));
        if (packages.has(id) && packages.get(id) !== dirname(file)) gap('duplicate-package', file, id);
        packages.set(id, dirname(file));
        unit(file, id, 'go-package');
    }
    for (const { File: file, Line: line, Kind: kind, Value: value } of facts) {
        if (kind === 'route') routes.push({ owner: ctx.owners.get(file), route: value, file, line });
        if (kind !== 'import') continue;
        if (packages.has(value)) link(file, line, value, value);
        else if (value.startsWith('kiao/') || modules.some(m => value.startsWith(m.name + '/'))) gap('unresolved', file, value, line);
    }
    for (const mod of modules) {
        if (!files.some(f => f.startsWith(mod.root + '/') && ctx.fileUnits.has(f))) gap('empty-module', mod.root, mod.name);
    }
    return modules;
}

function typescriptImports(ctx, files) {
    const { read, unit, link, gap, model, routes, assembly } = ctx;
    const host = model.byId.get('dashboard').root;
    const aliases = JSON.parse(read(join(host, 'tsconfig.paths.json'))).compilerOptions.paths;
    const all = new Set(files);
    const packages = new Map(), external = new Set();
    const lock = join(host, 'package-lock.json');
    if (ctx.exists(lock)) {
        for (const path of Object.keys(JSON.parse(read(lock)).packages)) {
            if (path.startsWith('node_modules/')) external.add(path.slice('node_modules/'.length).replace(/^@types\//, ''));
        }
    }
    for (const element of model.elements) {
        if (!element.root) continue;
        const manifest = join(element.root, 'package.json');
        if (!ctx.exists(manifest)) continue;
        const pkg = JSON.parse(read(manifest));
        if (pkg.name) packages.set(pkg.name, { root: element.root, exports: pkg.exports });
        for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies })) {
            if (range.startsWith('file:')) ctx.requirements.push({ kind: 'npm', file: manifest, dependency: name });
            else external.add(name);
        }
    }
    const extensions = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
    function resolve(path) {
        const base = path.replace(/\.[cm]?jsx?$/, '');
        for (const candidate of [path, base, join(base, 'index')]) {
            for (const ext of extensions) if (all.has(candidate + ext)) return candidate + ext;
        }
    }
    function imported(file, line, spec, kind) {
        const name = spec.split('?')[0];
        if (isBuiltin(name) || /\.(css|scss|svg|png|jpg|webp|woff2?|wasm|json|md|html|txt|pdf)$/.test(name)) return;
        const pkgName = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
        let path;
        if (name.startsWith('.')) path = join(dirname(file), name);
        else if (name.startsWith('/')) path = join(host, name);
        else {
            for (const [pattern, [dest]] of Object.entries(aliases)) {
                if (pattern === name || (pattern.endsWith('*') && name.startsWith(pattern.slice(0, -1)))) {
                    path = join(host, dest.replace('*', name.slice(pattern.length - 1)));
                    break;
                }
            }
            if (!path && packages.has(pkgName)) {
                const pkg = packages.get(pkgName);
                const subpath = name.slice(pkgName.length);
                const entry = pkg.exports?.['.' + subpath];
                const dist = typeof entry === 'string' ? entry : entry?.import || entry?.default;
                path = join(pkg.root, dist?.startsWith('./dist/') ? dist.replace('./dist/', 'src/') : 'src/' + (subpath.slice(1) || 'index'));
            }
            if (!path && external.has(pkgName)) return;
        }
        const target = path && resolve(path);
        if (target) link(file, line, target, spec, kind);
        else gap('unresolved', file, spec, line);
    }
    for (const file of files) {
        const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, false);
        const lineOf = node => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        if (source.parseDiagnostics.length) {
            const diagnostic = source.parseDiagnostics[0];
            gap('parse', file, ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
                source.getLineAndCharacterOfPosition(diagnostic.start).line + 1);
            continue;
        }
        unit(file, file, 'script-file');
        function visit(node) {
            let spec, dynamic = false;
            if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
            // These two sites resolve through the host's assembly edges. A direct
            // core → plugin import would still violate dashboard.core-independent.
            if (ts.isImportDeclaration(node) && file === assembly?.virtual.file &&
                spec.text === assembly.virtual.specifier && spec.getStart(source) === assembly.virtual.offset) return;
            if (ts.isExternalModuleReference(node)) spec = node.expression;
            if (ts.isImportTypeNode(node)) spec = node.argument.literal;
            if (ts.isCallExpression(node)) {
                const callee = node.expression;
                dynamic = callee.kind === ts.SyntaxKind.ImportKeyword;
                if (dynamic || (ts.isIdentifier(callee) && callee.text === 'require')) {
                    spec = node.arguments[0];
                    const bundle = dynamic && file === assembly?.dynamic.file && node.getStart(source) === assembly.dynamic.offset;
                    if (!bundle && (!spec || !ts.isStringLiteralLike(spec)))
                        gap('computed-import', file, 'Non-literal module specifier', lineOf(node));
                }
                if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
                    && ['app', 'router'].includes(callee.expression.text) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
                    routes.push({ owner: ctx.owners.get(file), route: callee.name.text.toUpperCase() + ' ' + node.arguments[0].text,
                        file, line: lineOf(node) });
                }
            }
            if (spec && ts.isStringLiteralLike(spec)) imported(file, lineOf(spec), spec.text, dynamic ? 'dynamic' : 'static');
            ts.forEachChild(node, visit);
        }
        visit(source);
    }
}

// These extractors cover explicit source directives, without compiler name binding.
function mobileImports(ctx, files) {
    const { read, unit, link, gap } = ctx;
    const jvm = new Map(), sources = new Map(), dartPackages = new Map();
    for (const element of ctx.model.elements) {
        if (!element.root) continue;
        const pubspec = join(element.root, 'pubspec.yaml');
        if (ctx.exists(pubspec)) {
            const name = read(pubspec).match(/^name:\s*([\w-]+)/m)?.[1];
            if (name) dartPackages.set('package:' + name, join(element.root, 'lib'));
        }
    }
    for (const file of files) {
        const source = read(file).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
            token => token.startsWith('/') || token.startsWith('"""') || token.startsWith("'''") ? token.replace(/[^\n]/g, ' ') : token);
        sources.set(file, source);
        unit(file, file, file.endsWith('.dart') ? 'dart-file' : 'jvm-file');
        if (file.endsWith('.dart')) continue;
        const pkg = source.match(/^\s*package\s+([\w.]+)/m)?.[1];
        if (!pkg) { gap('no-package', file, 'Missing JVM package'); continue; }
        const names = new Set([file.split('/').pop().split('.')[0]]);
        for (const m of source.matchAll(/^(?:(?:public|data|open|internal|sealed|enum|abstract|final|suspend|inline|const|annotation)\s+)*(?:class|interface|object|fun|typealias|val)\s+(\w+)/gm)) names.add(m[1]);
        for (const name of names) {
            const key = pkg + '.' + name;
            jvm.set(key, jvm.has(key) ? null : file);
        }
    }
    for (const [file, source] of sources) {
        const dart = file.endsWith('.dart');
        const pattern = dart ? /^[ \t]*(?:import|export|part)\s+["']([^"']+)["']/gm : /^[ \t]*import\s+(?:static\s+)?([\w.*]+)/gm;
        for (const match of source.matchAll(pattern)) {
            const spec = match[1];
            const line = source.slice(0, match.index).split('\n').length;
            let target;
            if (dart) {
                if (spec.includes(':')) {
                    const root = dartPackages.get(spec.split('/')[0]);
                    if (!root) continue;
                    target = join(root, spec.slice(spec.indexOf('/') + 1));
                } else target = join(dirname(file), spec);
            } else {
                if (!spec.startsWith('kiao.')) continue;
                let key = spec;
                while (!jvm.has(key) && key.includes('.')) key = key.slice(0, key.lastIndexOf('.'));
                target = jvm.get(key);
            }
            if (target && sources.has(target)) link(file, line, target, spec);
            else gap('unresolved', file, spec, line);
        }
    }
}

module.exports = { runGo, goImports, typescriptImports, mobileImports };
