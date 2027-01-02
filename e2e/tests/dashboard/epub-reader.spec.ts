import JSZip from 'jszip';
import { test, expect, fileUrl, resetViewState, workerApi } from '../harness';

test.afterEach(resetViewState);

test('reads an EPUB with an XML processing instruction and preserves the stored book', async ({ page, request }) => {
    const book = new JSZip();
    book.file('mimetype', 'application/epub+zip');
    book.file('META-INF/container.xml', `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`);
    book.file('book.opf', `<package version="3.0" unique-identifier="id" xmlns="http://www.idpf.org/2007/opf">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:identifier id="id">urn:example:epub-reader</dc:identifier>
            <dc:title>Exemple EPUB</dc:title><dc:language>fr</dc:language>
            <meta property="dcterms:modified">2026-12-19T00:00:00Z</meta>
        </metadata>
        <manifest>
            <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
            <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
            <item id="style" href="book.css" media-type="text/css"/>
        </manifest>
        <spine><itemref idref="chapter"/></spine>
    </package>`);
    book.file('nav.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <head><title>Sommaire</title></head>
        <body><nav epub:type="toc"><ol><li><a href="chapter.xhtml">Premier chapitre</a></li></ol></nav></body>
    </html>`);
    book.file('chapter.xhtml', `<?xml-stylesheet type="text/css" href="book.css"?>
    <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Premier chapitre</title></head>
        <body><h1>Premier chapitre</h1><p>Le texte du livre reste lisible.</p></body>
    </html>`);
    book.file('book.css', 'p { line-height: 1.5; }');

    const name = 'instructions-xml.epub';
    const path = `epub-${Date.now()}/${name}`;
    const buffer = await book.generateAsync({ type: 'nodebuffer' });
    const uploaded = await request.put(`${workerApi()}/update?path=${encodeURIComponent(path)}`, {
        multipart: { file: { name, mimeType: 'application/epub+zip', buffer } },
    });
    expect(uploaded.ok()).toBeTruthy();

    try {
        await page.goto(path);
        const chapter = page.locator('.epub-view iframe').filter({ visible: true }).contentFrame();
        await expect(chapter.getByRole('heading', { name: 'Premier chapitre' })).toBeVisible();
        await expect(chapter.getByText('Le texte du livre reste lisible.')).toBeVisible();

        const stored = await request.get(fileUrl(path));
        expect(stored.ok()).toBeTruthy();
        expect(await stored.body()).toEqual(buffer);
    } finally {
        const removed = await request.delete(`${workerApi()}/delete?path=${encodeURIComponent(path)}`);
        expect(removed.ok()).toBeTruthy();
    }
});
