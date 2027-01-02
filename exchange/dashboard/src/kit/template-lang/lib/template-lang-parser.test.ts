import { describe, it, expect } from 'vitest';
import { flowNodeBodyTemplate, titleToId, idToTitle, parseTempMd, serializeTempMd } from 'kiao-worker/template-lang';
import { TemplateCollectionV0 } from 'kiao-worker/template-lang';

describe('titleToId', () => {
    it('converts multi-word title to camelCase', () => {
        expect(titleToId('Output image format')).toBe('outputImageFormat');
    });

    it('returns single word lowercase', () => {
        expect(titleToId('commit')).toBe('commit');
    });

    it('returns already camelCase as-is', () => {
        expect(titleToId('outputImageFormat')).toBe('outputImageFormat');
    });

    it('handles extra spaces', () => {
        expect(titleToId('  hot   reloading  ')).toBe('hotReloading');
    });
});

describe('idToTitle', () => {
    it('converts camelCase to title', () => {
        expect(idToTitle('outputImageFormat')).toBe('Output image format');
    });

    it('handles single word', () => {
        expect(idToTitle('commit')).toBe('Commit');
    });

    it('handles already uppercase first letter', () => {
        expect(idToTitle('Root')).toBe('Root');
    });
});

describe('parseTempMd', () => {
    it('reads fenced templates and ignores the legacy index', () => {
        const md = `# Prompt

Hello world

## Root

### textTemplate

\`\`\`text
Generate an image of a house in the forest. \${outputImageFormat}
\`\`\`

## Output image format

### defaultText

\`\`\`text
Use any image format that suits you.
\`\`\`

### textTemplate

\`\`\`markdown
Format the image as **png**.
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.name).toBe('Prompt');
        expect(result).not.toHaveProperty('index');
        expect(serializeTempMd(result)).not.toContain('Hello world');
        expect(result.rootTemplate.id).toBe('root');
        expect(result.rootTemplate.textTemplate).toBe('Generate an image of a house in the forest. ${outputImageFormat}');
        expect(result.subTemplates).toHaveLength(1);
        expect(result.subTemplates[0].id).toBe('outputImageFormat');
        expect(result.subTemplates[0].defaultText).toBe('Use any image format that suits you.');
        expect(result.subTemplates[0].textTemplate).toBe('Format the image as **png**.');
    });

    it('tolerates different language tags', () => {
        const md = `# Test

## Root

### textTemplate

\`\`\`markdown
Hello **world**
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.rootTemplate.textTemplate).toBe('Hello **world**');
    });

    it('tolerates content without code fences (backward compat)', () => {
        const md = `# Test

## Root

### textTemplate

Hello world
`;
        const result = parseTempMd(md);
        expect(result.rootTemplate.textTemplate).toBe('Hello world');
    });

    it('parses template with no sub-templates', () => {
        const md = `# Simple

## Root

### textTemplate

\`\`\`text
Hello world
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.name).toBe('Simple');
        expect(result.rootTemplate.textTemplate).toBe('Hello world');
        expect(result.subTemplates).toHaveLength(0);
    });

    it.each(['', '# \n\n'])('reads unnamed templates with preamble %j', preamble => {
        const md = preamble + `## Root

### textTemplate

\`\`\`text
content
\`\`\`
`;
        expect(parseTempMd(md)).toEqual({
            rootTemplate: { id: 'root', textTemplate: 'content' },
            subTemplates: [],
        });
    });

    it('parses sub-template without defaultText', () => {
        const md = `# Test

## Root

### textTemplate

\`\`\`text
\${title}
\`\`\`

## Title

### textTemplate

\`\`\`text
My title
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.subTemplates[0].id).toBe('title');
        expect(result.subTemplates[0].defaultText).toBeUndefined();
        expect(result.subTemplates[0].textTemplate).toBe('My title');
    });

    it('parses sub-template with empty defaultText', () => {
        const md = `# Test

## Root

### textTemplate

\`\`\`text
\${title}
\`\`\`

## Title

### defaultText

\`\`\`text

\`\`\`

### textTemplate

\`\`\`text
My title
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.subTemplates[0].defaultText).toBe('');
    });

    it('parses multiline template content', () => {
        const md = `# Test

## Root

### textTemplate

\`\`\`text
Line 1
Line 2
Line 3
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.rootTemplate.textTemplate).toBe('Line 1\nLine 2\nLine 3');
    });

    it('parses multiple sub-templates', () => {
        const md = `# Test

## Root

### textTemplate

\`\`\`text
\${title}\${instructions}
\`\`\`

## Title

### textTemplate

\`\`\`text
The title
\`\`\`

## Instructions

### defaultText

\`\`\`text
Default instructions
\`\`\`

### textTemplate

\`\`\`text
Custom instructions
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.subTemplates).toHaveLength(2);
        expect(result.subTemplates[0].id).toBe('title');
        expect(result.subTemplates[1].id).toBe('instructions');
        expect(result.subTemplates[1].defaultText).toBe('Default instructions');
    });
});

describe('serializeTempMd', () => {
    it('serializes with code fences', () => {
        const template: TemplateCollectionV0 = {
            name: 'Prompt',
            rootTemplate: { id: 'root', textTemplate: 'Generate an image of a house in the forest. ${outputImageFormat}' },
            subTemplates: [
                { id: 'outputImageFormat', textTemplate: 'Format the image as png.', defaultText: 'Use any image format that suits you.' }
            ]
        };
        const result = serializeTempMd(template);
        expect(result).toBe(`# Prompt

## Root

### textTemplate

\`\`\`text
Generate an image of a house in the forest. \${outputImageFormat}
\`\`\`

## Output image format

### defaultText

\`\`\`text
Use any image format that suits you.
\`\`\`

### textTemplate

\`\`\`text
Format the image as png.
\`\`\`
`);
    });

    it('serializes template with no sub-templates', () => {
        const template: TemplateCollectionV0 = {
            name: 'Simple',
            rootTemplate: { id: 'root', textTemplate: 'Hello' },
            subTemplates: []
        };
        const result = serializeTempMd(template);
        expect(result).toBe(`# Simple

## Root

### textTemplate

\`\`\`text
Hello
\`\`\`
`);
    });

    it('omits defaultText section when undefined', () => {
        const template: TemplateCollectionV0 = {
            name: 'Test',
            rootTemplate: { id: 'root', textTemplate: '${title}' },
            subTemplates: [{ id: 'title', textTemplate: 'My title' }]
        };
        const result = serializeTempMd(template);
        expect(result).not.toContain('### defaultText');
    });
});

describe('headings inside code fences', () => {
    it('ignores markdown headings inside template content', () => {
        const md = `# Doc Writer

## Root

### textTemplate

\`\`\`text
Write a document with these sections:
## Introduction
Describe the topic.
## Conclusion
Wrap it up.
\`\`\`

## Footer

### textTemplate

\`\`\`text
### Footnotes
See references.
\`\`\`
`;
        const result = parseTempMd(md);
        expect(result.name).toBe('Doc Writer');
        expect(result.rootTemplate.textTemplate).toBe(
            'Write a document with these sections:\n## Introduction\nDescribe the topic.\n## Conclusion\nWrap it up.'
        );
        expect(result.subTemplates).toHaveLength(1);
        expect(result.subTemplates[0].id).toBe('footer');
        expect(result.subTemplates[0].textTemplate).toBe('### Footnotes\nSee references.');
    });

    it('round-trips content with markdown headings', () => {
        const template: TemplateCollectionV0 = {
            name: 'Markdown Heavy',
            rootTemplate: { id: 'root', textTemplate: '## Title\nSome text\n### Subtitle\nMore text' },
            subTemplates: []
        };
        const serialized = serializeTempMd(template);
        const parsed = parseTempMd(serialized);
        expect(parsed.rootTemplate.textTemplate).toBe(template.rootTemplate.textTemplate);
    });
});

describe('round-trip', () => {
    it('round-trips an unnamed template with an unfinished section and Markdown fences', () => {
        const template: TemplateCollectionV0 = {
            rootTemplate: { id: 'root', textTemplate: '```sh\n# Comment\n```\n## Heading' },
            subTemplates: [{ id: '', textTemplate: 'A section being drafted' }],
        };
        const serialized = serializeTempMd(template);
        expect(serialized).toMatch(/^## Root\n/);
        expect(serializeTempMd({ ...template, name: '  ' })).toBe(serialized);
        expect(parseTempMd(serialized)).toEqual(template);
    });

    it('parseTempMd(serializeTempMd(t)) preserves template', () => {
        const template: TemplateCollectionV0 = {
            name: 'Round Trip',
            rootTemplate: { id: 'root', textTemplate: '${title}${body}' },
            subTemplates: [
                { id: 'title', textTemplate: 'The title' },
                { id: 'hotReloading', textTemplate: 'Hot reload enabled', defaultText: 'No hot reload' }
            ]
        };
        const serialized = serializeTempMd(template);
        const parsed = parseTempMd(serialized);
        expect(parsed.name).toBe(template.name);
        expect(parsed.rootTemplate.id).toBe('root');
        expect(parsed.rootTemplate.textTemplate).toBe(template.rootTemplate.textTemplate);
        expect(parsed.subTemplates).toHaveLength(2);
        expect(parsed.subTemplates[0].id).toBe('title');
        expect(parsed.subTemplates[0].textTemplate).toBe('The title');
        expect(parsed.subTemplates[0].defaultText).toBeUndefined();
        expect(parsed.subTemplates[1].id).toBe('hotReloading');
        expect(parsed.subTemplates[1].textTemplate).toBe('Hot reload enabled');
        expect(parsed.subTemplates[1].defaultText).toBe('No hot reload');
    });
});

describe('flowNodeBodyTemplate', () => {
    it('uses the entire description as Root when it has no template structure', () => {
        const body = 'Read ${what:text}.';

        expect(flowNodeBodyTemplate(body, true)).toEqual({
            rootTemplate: { id: 'root', textTemplate: body },
            subTemplates: [],
        });
    });

    it('reads a multi-part description without its legacy title or index', () => {
        const body = '# Review\n\nNotes for the old template.\n\n## Root\n\n### textTemplate\n\nReview ${artifact:text}.';

        expect(flowNodeBodyTemplate(body, true)).toEqual({
            rootTemplate: { id: 'root', textTemplate: 'Review ${artifact:text}.' },
            subTemplates: [],
        });
        expect(flowNodeBodyTemplate(body, false).rootTemplate.textTemplate).toBe(body);
    });
});
