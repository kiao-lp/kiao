import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { plugin } from './index';

const file = (path: string) => ({
    path,
    isDirectory: false,
    size: 0,
    lastModified: 0,
});

const labelOf = (path: string) => {
    const config = plugin.fileConfigFor(file(path));
    if (!config) throw new Error(`${path} is not claimed`);
    const Label = config.fileLabelCmp;
    return render(<Label file={file(path)} />).container.textContent;
};

describe('CodeEditor plugin', () => {
    it.each([
        'app.ts', 'App.tsx', 'server.mts', 'server.cts',
        'main.js', 'App.jsx', 'build.mjs', 'build.cjs',
        'Main.java', 'lib.rs', 'main.go', 'go.mod', 'go.sum', 'go.work',
        'Main.kt', 'build.gradle.kts', 'main.py',
        'query.sql',
        'package.json', 'deploy.sh', 'deploy.bash',
        'deploy.ash', 'deploy.dash', 'deploy.ksh', 'deploy.zsh',
        'bin/Deploy.PS1', 'Tools.psm1', 'Tools.psd1',
        'pom.xml', 'compose.yml', 'compose.yaml', 'application.properties', '.gitignore',
        'web/site.CSS', 'web/index.html', 'src/main.cpp', 'src/lib.h', 'run.rb', 'settings.toml',
        'build/Dockerfile', 'build/Makefile', 'project/.editorconfig', 'project/.env',
    ])('handles %s', (path) => {
        expect(plugin.fileConfigFor(file(path))).not.toBeNull();
    });

    it('leaves alone what other plugins own', () => {
        expect(plugin.fileConfigFor(file('notes.md'))).toBeNull();
        expect(plugin.fileConfigFor(file('notes.txt'))).toBeNull();
        expect(plugin.fileConfigFor(file('events.jsonl'))).toBeNull();
        expect(plugin.fileConfigFor(file('deploy.fish'))).toBeNull();
        expect(plugin.fileConfigFor(file('deploy.cmd'))).toBeNull();
    });

    it('matches tool filenames exactly and leaves directories and binaries alone', () => {
        expect(plugin.fileConfigFor(file('myDockerfile'))).toBeNull();
        expect(plugin.fileConfigFor(file('data.glb'))).toBeNull();
        expect(plugin.fileConfigFor({ ...file('assets.css'), isDirectory: true })).toBeNull();
    });

    // Sibling index files would show the same name without the extension.
    it('keeps a source file extension in its label', () => {
        expect(labelOf('src/index.ts')).toBe('index.ts');
        expect(labelOf('src/index.tsx')).toBe('index.tsx');
        expect(labelOf('cmd/main.go')).toBe('main.go');
        expect(labelOf('go.mod')).toBe('go.mod');
        expect(labelOf('pkg/__init__.py')).toBe('__init__.py');
        expect(labelOf('db/query.sql')).toBe('query.sql');
    });

    it('drops the extension of the kinds a store holds one of per name', () => {
        expect(labelOf('config.json')).toBe('config');
        expect(labelOf('bin/deploy.sh')).toBe('deploy');
    });

    // `.gitignore` without its extension would be empty.
    it('keeps a configuration file extension in its label', () => {
        expect(labelOf('src/main/resources/application.yml')).toBe('application.yml');
        expect(labelOf('src/main/resources/application.properties')).toBe('application.properties');
        expect(labelOf('.gitignore')).toBe('.gitignore');
    });
});
