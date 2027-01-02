import { readFileSync } from 'node:fs';
import { decode, encode } from '@jridgewell/sourcemap-codec';
import { MagicString } from 'magic-string';
import { walk } from 'estree-walker';

// Oxc sometimes maps the body but neither empty parameter list in () => () => cleanup().
// Vite expands the imported callee in SSR. Istanbul then assigns both declarations
// the same range and combines the two functions before the profiles even meet.
// Backfill only verbatim prefixes immediately before a mapped token in both texts.
function anchorArrows(map, code, id) {
    if (map.sources?.length !== 1 || !map.mappings) return;
    const source = (map.sourcesContent?.[0] ?? readFileSync(id, 'utf8')).split('\n');
    const lines = code.split('\n');
    const rows = decode(map.mappings);
    const arrow = '() => ';
    for (const [line, row] of rows.entries()) {
        const text = lines[line];
        if (!text?.includes(arrow)) continue;
        const anchors = [];
        for (const [i, [column, file, original, start]] of row.entries()) {
            if (file !== 0) continue;
            const previous = row[i - 1]?.[0] ?? -1;
            for (let offset = arrow.length; column - offset > previous && start >= offset; offset += arrow.length) {
                if (!text.startsWith(arrow, column - offset) || !source[original]?.startsWith(arrow, start - offset)) break;
                anchors.push([column - offset, file, original, start - offset]);
            }
        }
        if (anchors.length) rows[line] = row.concat(anchors).sort((a, b) => a[0] - b[0]);
    }
    map.mappings = encode(rows);
}

// Run after TS/JSX lowering and before Vite's import analysis in both coverage jobs.
// Only the disposable coverage configs install this plugin.
function sourceLocations() {
    return {
        name: 'kiao-coverage-locations', enforce: 'post',
        transform(code, id) {
            if (!/\/(?:exchange\/dashboard|reference\/kiao-style)\/src\/.*\.[cm]?[jt]sx?$/.test(id) ||
                /\.(?:spec|test)\./.test(id)) return;
            if (code.includes('() => ')) anchorArrows(this.getCombinedSourcemap(), code, id);
            const edits = new MagicString(code);
            // Dev import analysis rewrites URLs and prepends the environment on
            // the same line without a column map. Isolate the following tokens.
            if (code.includes('import.meta.env')) edits.prepend('\n');
            const ast = this.parse(code);
            const imports = new Set(ast.body.flatMap(node =>
                node.type === 'ImportDeclaration' ? node.specifiers.map(s => s.local.name) : []));
            walk(ast, {
                enter(node) {
                    if (node.type === 'ImportExpression' && node.source.type === 'Literal')
                        edits.appendLeft(node.source.end, '\n');
                    // Vitest ignores __vite_ssr_import_N__.binding[key] as an
                    // import binding. Force a value read for the actual lookup.
                    const init = node.type === 'VariableDeclarator' && node.init;
                    if (init?.type === 'MemberExpression' && init.computed && init.object.type === 'Identifier' &&
                        imports.has(init.object.name)) {
                        edits.overwrite(init.object.start, init.object.end, '(0, ' + init.object.name + ')');
                    }
                },
            });
            if (edits.hasChanged()) return { code: edits.toString(),
                map: edits.generateMap({ source: id, includeContent: true, hires: 'boundary' }) };
        },
    };
}

export { sourceLocations, anchorArrows };
