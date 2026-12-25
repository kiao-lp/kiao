/** Convert feature matrices to the one-profile Criteria × Options Matrix format. */

const fs = require('node:fs');
const path = require('node:path');
const helpers = process.env.KIAO_MIGRATION_LIB || path.join(__dirname, 'lib');
const { dcmsRoot, loadIgnore, scan, loadJson } = require(path.join(helpers, 'kiao-fs'));
const { fixLinks, renameOp } = require(path.join(helpers, 'link-fix'));
const { toStoreName } = require(path.join(helpers, 'store-name'));

const OLD_EXTENSION = '.fmat.json';
const EXTENSION = '.cropt.json';
const ASSESSMENTS = new Set(['ootb', 'configuration', 'customization', 'not-supported']);
const REQUIREMENTS = new Set(['must', 'should', 'could', 'wont']);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNamed = (value) => isRecord(value) && typeof value.id === 'string' && typeof value.label === 'string';
const isAssessment = (value) => ASSESSMENTS.has(value) || (isRecord(value) && ASSESSMENTS.has(value.level));
const isOption = (value) => isNamed(value) && isRecord(value.support) &&
    !Object.hasOwn(value, 'assessments') && Object.values(value.support).every(isAssessment);
const isProfile = (value) => isRecord(value) && typeof value.label === 'string' && isRecord(value.weights) &&
    !Object.hasOwn(value, 'levels') && Object.values(value.weights).every((level) => REQUIREMENTS.has(level));

function convert(data) {
    if (!isRecord(data) || Object.hasOwn(data, 'criteria') || !Array.isArray(data.features) ||
        !data.features.every(isNamed) || !Array.isArray(data.options) || !data.options.every(isOption)) {
        return [];
    }
    const { features: criteria, options, requirements, ...metadata } = data;
    const profiles = Array.isArray(requirements) ? requirements : requirements === undefined ? [] : [requirements];
    if (!profiles.every(isProfile)) return [];

    const matrix = { ...metadata, criteria, options: options.map(({ support: assessments, ...option }) => ({
        ...option,
        assessments,
    })) };
    if (profiles.length === 0) return [matrix];
    return profiles.map(({ weights: levels, ...profile }) => ({ ...matrix, requirements: { ...profile, levels } }));
}

function outputsFor(file) {
    let data;
    try {
        data = loadJson(file);
    } catch (error) {
        if (error instanceof SyntaxError) return [];
        throw error;
    }
    const base = path.basename(file, OLD_EXTENSION);
    const dir = path.dirname(file);
    return convert(data).map((document, index) => {
        const profile = document.requirements;
        const suffix = typeof profile?.id === 'string' && /^[a-z0-9_-]+$/i.test(profile.id) ? profile.id : index + 1;
        const name = index === 0 ? base : toStoreName(`${base} (${suffix})`, `${base} (${index + 1})`);
        return { file: path.join(dir, name + EXTENSION), content: JSON.stringify(document, null, 2) + '\n' };
    });
}

function destinationState({ file, content }) {
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!existing) return 'available';
    return existing.isFile() && fs.readFileSync(file, 'utf8') === content ? 'converted' : 'occupied';
}

function writeOutput(output, mode) {
    if (destinationState(output) === 'converted') return;
    const work = fs.mkdtempSync(path.join(path.dirname(output.file), '.cropt-migration-'));
    const staged = path.join(work, 'matrix');
    try {
        fs.writeFileSync(staged, output.content, { mode });
        // Publish complete data without replacing an existing file, even if another writer created it.
        fs.linkSync(staged, output.file);
    } finally {
        fs.rmSync(work, { recursive: true, force: true });
    }
}

function main() {
    const root = dcmsRoot();
    const ignore = loadIgnore(root);
    const relative = (file) => path.relative(root, file).split(path.sep).join('/');
    const candidates = scan(root, [OLD_EXTENSION], ignore).sort().map((file) => ({ file, outputs: outputsFor(file) }));
    const claims = new Map();
    for (const { outputs } of candidates) {
        for (const { file } of outputs) claims.set(file, (claims.get(file) || 0) + 1);
    }
    const planned = candidates.filter(({ file, outputs }) => {
        if (!outputs.length) {
            console.warn(`criteria-options matrices: skipped ${relative(file)} (unexpected document shape)`);
            return false;
        }
        const conflict = outputs.find((output) => claims.get(output.file) > 1 || destinationState(output) === 'occupied');
        if (conflict) {
            console.warn(`criteria-options matrices: skipped ${relative(file)} (destination occupied: ${relative(conflict.file)})`);
            return false;
        }
        return true;
    });

    // Keep each source in place until its links and every profile have been written.
    const links = fixLinks(root, planned.map(({ file, outputs }) => renameOp(relative(file), relative(outputs[0].file))), ignore);
    for (const { file, substitutions } of links) {
        console.log(`criteria-options matrices: updated ${substitutions} link(s) in ${relative(file)}`);
    }
    let written = 0;
    for (const { file } of planned) {
        const outputs = outputsFor(file);
        if (outputs.length === 0) throw new Error(`Matrix changed during migration: ${relative(file)}`);
        const mode = fs.statSync(file).mode & 0o777;
        for (const output of outputs) writeOutput(output, mode);
        fs.unlinkSync(file);
        written += outputs.length;
        console.log(`criteria-options matrices: ${relative(file)} → ${outputs.map((output) => relative(output.file)).join(', ')}`);
    }
    console.log(`criteria-options matrices: converted ${planned.length} source(s) to ${written} document(s)`);
}

if (require.main === module) main();
