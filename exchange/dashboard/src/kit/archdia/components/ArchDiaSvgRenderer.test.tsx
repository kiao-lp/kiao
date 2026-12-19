/** @vitest-environment jsdom */
import { describe, it, expect } from 'vitest';
import { render, fireEvent } from 'src/test/render';
import { ArchDiaSvgRenderer, DisplayOptions } from './ArchDiaSvgRenderer';
import { DiagramScene, ArchDiaLayout } from '../lib/archdia-model';

// jsdom has no screen transform. Supply the inverse of a zoomed canvas when needed.
const canvasOf = (container: HTMLElement, scale = 1) => {
    const svg = container.querySelector('svg')!;
    svg.getScreenCTM = () => scale === 1 ? null : ({
        inverse: () => ({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 }),
    } as DOMMatrix);
    return svg;
};

describe('ArchDiaSvgRenderer rendering', () => {

    const scene: DiagramScene = {
        components: [
            {
                name: 'UserClass',
                type: 'class',
                members: [
                    { kind: 'property', text: 'id: string', visibility: '+' },
                    { kind: 'method', text: 'login(password: string): boolean', visibility: '+' }
                ]
            },
            {
                name: 'AuthService',
                type: 'component',
                stereotype: 'service'
            }
        ],
        containers: [],
        relations: []
    };

    const layout: ArchDiaLayout = {
        size: { width: 1000, height: 800 },
        positions: {
            UserClass: { x: 100, y: 100 },
            AuthService: { x: 400, y: 100 }
        }
    };

    it('renders class diagrams with properties and methods', () => {
        const { container } = render(
            <ArchDiaSvgRenderer layout={layout} scene={scene} />
        );

        const svgText = container.textContent || '';
        expect(svgText).toContain('UserClass');
        expect(svgText).toContain('+ id: string');
        expect(svgText).toContain('+ login(password: string): boolean');
    });

    it('hides methods when displayOptions.showMethods is false', () => {
        const displayOptions: DisplayOptions = {
            showMethods: false,
            showProperties: true,
            showTypes: true
        };

        const { container } = render(
            <ArchDiaSvgRenderer layout={layout} scene={scene} displayOptions={displayOptions} />
        );

        const svgText = container.textContent || '';
        expect(svgText).toContain('+ id: string');
        expect(svgText).not.toContain('+ login(password: string): boolean');
    });

    it('hides properties when displayOptions.showProperties is false', () => {
        const displayOptions: DisplayOptions = {
            showMethods: true,
            showProperties: false,
            showTypes: true
        };

        const { container } = render(
            <ArchDiaSvgRenderer layout={layout} scene={scene} displayOptions={displayOptions} />
        );

        const svgText = container.textContent || '';
        expect(svgText).not.toContain('+ id: string');
        expect(svgText).toContain('+ login(password: string): boolean');
    });

    it('strips types from properties and methods when displayOptions.showTypes is false', () => {
        const displayOptions: DisplayOptions = {
            showMethods: true,
            showProperties: true,
            showTypes: false
        };

        const { container } = render(
            <ArchDiaSvgRenderer layout={layout} scene={scene} displayOptions={displayOptions} />
        );

        const svgText = container.textContent || '';

        expect(svgText).toContain('+ id');
        expect(svgText).not.toContain('+ id: string');

        expect(svgText).toContain('+ login(password)');
        expect(svgText).not.toContain('+ login(password: string): boolean');
    });

    it('renders components with stereotypes', () => {
        const { container } = render(
            <ArchDiaSvgRenderer layout={layout} scene={scene} />
        );

        const svgText = container.textContent || '';
        expect(svgText).toContain('AuthService');
        expect(svgText).toContain('«service»');
    });

    it('renders urbanization map elements with correct CSS classes', () => {
        const urmScene: DiagramScene = {
            components: [
                {
                    name: 'Fuzzy Search',
                    type: 'rectangle', // 'block' is the stereotype; 'rectangle' is the PlantUML type keyword.
                    stereotype: 'block',
                    parentIds: ['Discovery Experience']
                }
            ],
            containers: [
                {
                    id: 'Operational Zone',
                    label: 'Operational Zone',
                    stereotype: 'zone'
                },
                {
                    id: 'Discovery Experience',
                    label: 'Discovery Experience',
                    stereotype: 'district',
                    parentId: 'Operational Zone'
                }
            ],
            relations: []
        };

        const urmLayout: ArchDiaLayout = {
            size: { width: 1000, height: 800 },
            positions: {
                'Fuzzy Search': { x: 150, y: 150 }
            }
        };

        const { container } = render(
            <ArchDiaSvgRenderer layout={urmLayout} scene={urmScene} />
        );

        const zoneGroup = container.querySelector('.archdia-container-zone');
        expect(zoneGroup).not.toBeNull();
        expect(zoneGroup?.textContent).toContain('Operational Zone');
        expect(zoneGroup?.textContent).not.toContain('«zone»');

        const districtGroup = container.querySelector('.archdia-container-district');
        expect(districtGroup).not.toBeNull();
        expect(districtGroup?.textContent).toContain('Discovery Experience');
        expect(districtGroup?.textContent).not.toContain('«district»');

        const blockGroup = container.querySelector('.archdia-component-block');
        expect(blockGroup).not.toBeNull();
        expect(blockGroup?.textContent).toContain('Fuzzy Search');
        expect(blockGroup?.textContent).not.toContain('«block»');
    });

    it('renders a deployable perimeter with its name and no stereotype text', () => {
        const scene: DiagramScene = {
            components: [
                {
                    name: 'Document management',
                    type: 'rectangle',
                    stereotype: 'block',
                    // parentIds: containing district and deployable unit.
                    parentIds: ['Authoring', 'dashboard'],
                }
            ],
            containers: [
                { id: 'Authoring', label: 'Authoring', stereotype: 'district' },
                { id: 'dashboard', label: 'dashboard', stereotype: 'deployable' },
            ],
            relations: []
        };

        const layout: ArchDiaLayout = {
            size: { width: 1000, height: 800 },
            positions: { 'Document management': { x: 300, y: 200 } },
        };

        const { container } = render(<ArchDiaSvgRenderer layout={layout} scene={scene} />);

        const deployableGroup = container.querySelector('.archdia-container-deployable');
        expect(deployableGroup).not.toBeNull();
        expect(deployableGroup?.textContent).toContain('dashboard');
        expect(deployableGroup?.textContent).not.toContain('«deployable»');
    });

    it('renders ArchiMate leaves with their class and no stereotype text', () => {
        const scene: DiagramScene = {
            components: [
                { name: 'Content authoring', type: 'rectangle', stereotype: 'app-service', parentIds: ['dashboard'] },
                { name: 'Plugin hosting', type: 'rectangle', stereotype: 'app-function', parentIds: ['dashboard'] },
            ],
            containers: [{ id: 'dashboard', label: 'dashboard', stereotype: 'deployable' }],
            relations: []
        };

        const layout: ArchDiaLayout = {
            size: { width: 800, height: 600 },
            positions: { 'Content authoring': { x: 100, y: 100 }, 'Plugin hosting': { x: 100, y: 200 } },
        };

        const { container } = render(<ArchDiaSvgRenderer layout={layout} scene={scene} />);

        expect(container.querySelector('.archdia-component-app-service')).not.toBeNull();
        expect(container.querySelector('.archdia-component-app-function')).not.toBeNull();
        expect(container.textContent).not.toContain('«app-service»');
        expect(container.textContent).not.toContain('«app-function»');
    });

    it('renders multiple relations between same nodes as bezier curves', () => {
        const multiRelScene: DiagramScene = {
            components: [
                { name: 'A', type: 'component' },
                { name: 'B', type: 'component' }
            ],
            containers: [],
            relations: [
                { from: 'A', to: 'B', label: 'rel1' },
                { from: 'A', to: 'B', label: 'rel2' }
            ]
        };

        const multiRelLayout: ArchDiaLayout = {
            size: { width: 500, height: 500 },
            positions: {
                'A': { x: 100, y: 100 },
                'B': { x: 300, y: 100 }
            }
        };

        const { container } = render(
            <ArchDiaSvgRenderer layout={multiRelLayout} scene={multiRelScene} />
        );

        const relationPaths = container.querySelectorAll('.archdia-relation-line');
        expect(relationPaths.length).toBe(2);

        const pathData1 = relationPaths[0].getAttribute('d');
        const pathData2 = relationPaths[1].getAttribute('d');

        expect(pathData1).toContain('Q');
        expect(pathData1).not.toContain(' L ');
        expect(pathData2).toContain('Q');
    });

    it('renders recursive relations on the same node as cubic bezier loops', () => {
        const recursiveScene: DiagramScene = {
            components: [
                { name: 'A', type: 'component' }
            ],
            containers: [],
            relations: [
                { from: 'A', to: 'A', label: 'self-loop' }
            ]
        };

        const recursiveLayout: ArchDiaLayout = {
            size: { width: 500, height: 500 },
            positions: {
                'A': { x: 100, y: 100 }
            }
        };

        const { container } = render(
            <ArchDiaSvgRenderer layout={recursiveLayout} scene={recursiveScene} />
        );

        const relationPaths = container.querySelectorAll('.archdia-relation-line');
        expect(relationPaths.length).toBe(1);

        const pathData = relationPaths[0].getAttribute('d');

        expect(pathData).toContain('C');
        expect(pathData).not.toContain(' L ');
        expect(pathData).not.toContain(' Q ');
        expect(container.textContent).toContain('self-loop');
    });

    it('renders descriptions as foreignObject tooltips with HTML content (CSS powered)', () => {
        const descriptionsRaw = `## UserClass

This is a **bold** description with \`code\`.`;

        const { container } = render(
            <ArchDiaSvgRenderer layout={layout} scene={scene} descriptionsRaw={descriptionsRaw} />
        );

        const tooltip = container.querySelector('.archdia-inline-tooltip');
        expect(tooltip).not.toBeNull();

        const tooltipBody = container.querySelector('.archdia-tooltip-body');
        expect(tooltipBody).not.toBeNull();
        expect(tooltipBody?.innerHTML).toContain('<strong>bold</strong>');
        expect(tooltipBody?.innerHTML).toContain('<code>code</code>');
    });

    describe('C4 elements', () => {
        const c4Scene: DiagramScene = {
            components: [
                { name: 'Storefront', alias: 'storefront', type: 'rectangle', description: 'Cart & checkout' },
                { name: 'PSP', alias: 'psp', type: 'rectangle', external: true, description: 'Payment provider' },
            ],
            containers: [
                { id: 'ep', label: 'Elastic Path', stereotype: 'enterprise', description: 'The commerce platform' },
            ],
            relations: [
                { from: 'storefront', to: 'psp', label: 'Pays', description: 'Retries three times' },
            ],
        };

        const c4Layout: ArchDiaLayout = {
            size: { width: 1000, height: 800 },
            positions: {
                storefront: { x: 100, y: 100 },
                psp: { x: 400, y: 300 },
            },
        };

        it('marks external elements with their own class', () => {
            const { container } = render(<ArchDiaSvgRenderer layout={c4Layout} scene={c4Scene} />);

            const externals = container.querySelectorAll('.archdia-component-external');
            expect(externals.length).toBe(1);
            expect(externals[0].textContent).toContain('PSP');
        });

        it('shows inline element and relation descriptions as tooltips', () => {
            const { container } = render(<ArchDiaSvgRenderer layout={c4Layout} scene={c4Scene} />);

            const tooltips = [...container.querySelectorAll('.archdia-tooltip-body')]
                .map(t => t.textContent);
            expect(tooltips).toEqual(expect.arrayContaining([
                expect.stringContaining('Cart & checkout'),
                expect.stringContaining('Payment provider'),
                expect.stringContaining('The commerce platform'),
                expect.stringContaining('Retries three times'),
            ]));
        });

        it('lets a DESCRIPTIONS entry override an inline description', () => {
            const { container } = render(
                <ArchDiaSvgRenderer
                    layout={c4Layout}
                    scene={c4Scene}
                    descriptionsRaw={'## storefront\n\nThe **real** description.'}
                />
            );

            const tooltips = [...container.querySelectorAll('.archdia-tooltip-body')]
                .map(t => t.textContent ?? '');
            expect(tooltips.some(t => t.includes('The real description.'))).toBe(true);
            expect(tooltips.some(t => t.includes('Cart & checkout'))).toBe(false);
        });
    });

    describe('moving components and containers', () => {
        const nestedScene: DiagramScene = {
            containers: [
                { id: 'outer', label: 'Outer', description: 'Outer container' },
                { id: 'inner', label: 'Inner', parentId: 'outer', description: 'Inner container' },
                { id: 'empty', label: 'Empty', description: 'Unplaced children' },
            ],
            components: [
                { name: 'Direct', parentIds: ['outer'], description: 'Direct child' },
                { name: 'Nested', alias: 'nested', parentIds: ['outer', 'inner'], description: 'Nested child' },
                { name: 'Missing', parentIds: ['inner', 'empty'], description: 'Unplaced child' },
                { name: 'Outside', description: 'Outside both containers' },
                { name: 'Deep', parentIds: ['inner'], description: 'Child of the inner container only' },
            ],
            relations: [{ from: 'nested', to: 'Outside' }],
        };
        const nestedLayout: ArchDiaLayout = {
            size: { width: 1000, height: 800 },
            positions: {
                Direct: { x: 100, y: 100 },
                nested: { x: 300, y: 200 },
                Outside: { x: 700, y: 100 },
                Deep: { x: 300, y: 300 },
            },
        };
        const elementOf = (svg: SVGSVGElement, id: string) =>
            svg.querySelector(`[data-archdia-id="${id}"]`)!;
        const positionOf = (svg: SVGSVGElement, id: string) => {
            const box = elementOf(svg, id).querySelector('rect')!;
            return { x: Number(box.getAttribute('x')), y: Number(box.getAttribute('y')) };
        };

        it.each([
            { root: 'outer', moved: ['Direct', 'nested', 'Deep'], fixed: ['Outside'] },
            { root: 'inner', moved: ['nested', 'Deep'], fixed: ['Direct', 'Outside'] },
        ])('saves the rounded preview coordinates for the placed descendants of $root', ({ root, moved, fixed }) => {
            const saves: ArchDiaLayout['positions'][] = [];
            const { container } = render(
                <ArchDiaSvgRenderer layout={nestedLayout} scene={nestedScene} onPositionsChange={p => saves.push(p)} />
            );
            const svg = canvasOf(container, 0.25);
            const before = positionOf(svg, root);
            fireEvent.mouseDown(elementOf(svg, root), { clientX: 100, clientY: 100 });
            fireEvent.mouseMove(svg, { clientX: 143, clientY: 81 });

            expect(positionOf(svg, root)).toEqual({ x: before.x + 10.75, y: before.y - 4.75 });
            const expected = Object.fromEntries(moved.map(id => {
                const { x, y } = positionOf(svg, id);
                expect({ x, y }).toEqual({
                    x: nestedLayout.positions[id].x + 10.75,
                    y: nestedLayout.positions[id].y - 4.75,
                });
                return [id, { x: Math.round(x), y: Math.round(y) }];
            }));
            for (const id of fixed) {
                expect(positionOf(svg, id)).toEqual(nestedLayout.positions[id]);
            }
            expect(elementOf(svg, 'Missing')).toBeNull();
            expect(saves).toEqual([]);

            fireEvent.mouseUp(elementOf(svg, root));
            expect(saves).toEqual([expected]);
        });

        it('previews a component below the save threshold and saves it at one SVG unit', () => {
            const saves: ArchDiaLayout['positions'][] = [];
            const { container } = render(
                <ArchDiaSvgRenderer layout={nestedLayout} scene={nestedScene} onPositionsChange={p => saves.push(p)} />
            );
            const svg = canvasOf(container, 0.25);
            const component = elementOf(svg, 'nested');
            fireEvent.mouseDown(component, { clientX: 100, clientY: 100 });
            fireEvent.mouseMove(svg, { clientX: 103, clientY: 97 });
            expect(positionOf(svg, 'nested')).toEqual({ x: 300.75, y: 199.25 });
            fireEvent.mouseUp(component);
            expect(saves).toEqual([]);
            expect(positionOf(svg, 'nested')).toEqual({ x: 300, y: 200 });

            fireEvent.mouseDown(component, { clientX: 100, clientY: 100 });
            fireEvent.mouseMove(svg, { clientX: 103, clientY: 96 });
            expect(positionOf(svg, 'nested')).toEqual({ x: 300.75, y: 199 });
            fireEvent.mouseUp(component);
            expect(saves).toEqual([{ nested: { x: 301, y: 199 } }]);
        });

        it('reports an empty update when every descendant lacks a position', () => {
            const saves: ArchDiaLayout['positions'][] = [];
            const { container } = render(
                <ArchDiaSvgRenderer layout={nestedLayout} scene={nestedScene} onPositionsChange={p => saves.push(p)} />
            );
            const svg = canvasOf(container);
            const empty = elementOf(svg, 'empty');
            const before = positionOf(svg, 'empty');
            fireEvent.mouseDown(empty, { clientX: 10, clientY: 10 });
            fireEvent.mouseMove(svg, { clientX: 20, clientY: 30 });
            expect(positionOf(svg, 'empty')).toEqual(before);
            fireEvent.mouseUp(empty);
            expect(saves).toEqual([{}]);
        });

        it('keeps description clicks and relation bends separate from position saves', () => {
            const saves: ArchDiaLayout['positions'][] = [];
            const bends: unknown[] = [];
            const { container, getByRole, queryByRole } = render(
                <ArchDiaSvgRenderer
                    layout={nestedLayout}
                    scene={nestedScene}
                    onPositionsChange={p => saves.push(p)}
                    onDescriptionsRawChange={() => {}}
                    onBendsChange={b => bends.push(b)}
                />
            );
            const svg = canvasOf(container);
            const component = elementOf(svg, 'nested');
            fireEvent.mouseDown(component, { clientX: 310, clientY: 210 });
            fireEvent.mouseMove(svg, { clientX: 312, clientY: 209 });
            fireEvent.mouseUp(component);
            expect(getByRole('textbox')).toHaveValue('Nested child');
            fireEvent.blur(getByRole('textbox'));

            const handle = svg.querySelector('[data-archdia-bend="nested->Outside"]')!;
            fireEvent.mouseDown(handle, { clientX: 500, clientY: 150 });
            fireEvent.mouseMove(svg, { clientX: 502, clientY: 147 });
            expect(positionOf(svg, 'nested')).toEqual(nestedLayout.positions.nested);
            fireEvent.mouseUp(component);
            expect(bends).toEqual([{ 'nested->Outside': [2, -3] }]);
            expect(queryByRole('textbox')).toBeNull();
            expect(saves).toEqual([]);
        });
    });

    describe('moving a relation\'s centre', () => {

        const bendScene: DiagramScene = {
            components: [
                { name: 'A', type: 'component' },
                { name: 'B', type: 'component' },
            ],
            containers: [],
            relations: [{ from: 'A', to: 'B', label: 'calls' }],
        };

        const bendLayout: ArchDiaLayout = {
            size: { width: 500, height: 500 },
            positions: { A: { x: 100, y: 100 }, B: { x: 300, y: 100 } },
        };

        const handleOf = (container: HTMLElement) =>
            container.querySelector('[data-archdia-bend="A->B"]')!;

        it('offers a handle only where the centre can be moved', () => {
            const { container: readOnly } = render(
                <ArchDiaSvgRenderer layout={bendLayout} scene={bendScene} />
            );
            expect(readOnly.querySelector('.archdia-relation-handle')).toBeNull();

            const { container } = render(
                <ArchDiaSvgRenderer layout={bendLayout} scene={bendScene} onBendsChange={() => { }} />
            );
            expect(container.querySelector('.archdia-relation-handle')).not.toBeNull();
        });

        it('reports how far the centre was dragged, under the relation\'s own key', () => {
            const bends: Record<string, unknown>[] = [];
            const { container } = render(
                <ArchDiaSvgRenderer layout={bendLayout} scene={bendScene} onBendsChange={u => bends.push(u)} />
            );

            const svg = canvasOf(container);
            fireEvent.mouseDown(handleOf(container), { clientX: 200, clientY: 130 });
            fireEvent.mouseMove(svg, { clientX: 240, clientY: 60 });
            fireEvent.mouseUp(svg);

            expect(bends).toEqual([{ 'A->B': [40, -70] }]);
        });

        it('draws the curve through the centre it was given, and moves the label there', () => {
            const { container } = render(
                <ArchDiaSvgRenderer
                    layout={{ ...bendLayout, bends: { 'A->B': [0, -60] } }}
                    scene={bendScene}
                />
            );

            const d = container.querySelector('.archdia-relation-line')!.getAttribute('d')!;
            const [startY, controlY, endY] = d.match(/-?[\d.]+/g)!.map(Number).filter((_, i) => i % 2);

            // Elements at y=100, height 39: the line runs at 119.5; bent -60 it passes through 59.5.
            expect((startY + 2 * controlY + endY) / 4).toBeCloseTo(59.5, 6);
            expect(Number(container.querySelector('.archdia-relation-label')!.getAttribute('y')))
                .toBe(59.5 - 6);
        });

        it('straightens the relation again when its centre is double-clicked', () => {
            const bends: Record<string, unknown>[] = [];
            const { container } = render(
                <ArchDiaSvgRenderer
                    layout={{ ...bendLayout, bends: { 'A->B': [0, -60] } }}
                    scene={bendScene}
                    onBendsChange={u => bends.push(u)}
                />
            );

            fireEvent.doubleClick(handleOf(container));

            expect(bends).toEqual([{ 'A->B': null }]);
        });

        // Band width is tested in archdia-styles.test.ts.
        it('carries a band along the curve for the pointer to meet', () => {
            const { container } = render(
                <ArchDiaSvgRenderer layout={bendLayout} scene={bendScene} onBendsChange={() => { }} />
            );

            expect(container.querySelector('.archdia-relation-hit')!.getAttribute('d'))
                .toBe(container.querySelector('.archdia-relation-line')!.getAttribute('d'));

            // Read-only keeps the band for tooltips but is not bendable.
            const { container: readOnly } = render(
                <ArchDiaSvgRenderer layout={bendLayout} scene={bendScene} />
            );
            expect(readOnly.querySelector('.archdia-relation-hit')).not.toBeNull();
            expect(readOnly.querySelector('.archdia-relation-bendable')).toBeNull();
            expect(container.querySelector('.archdia-relation-bendable')).not.toBeNull();
        });

        it('leaves a relation alone when its centre is pressed but not moved', () => {
            const bends: Record<string, unknown>[] = [];
            const { container } = render(
                <ArchDiaSvgRenderer layout={bendLayout} scene={bendScene} onBendsChange={u => bends.push(u)} />
            );

            const svg = canvasOf(container);
            fireEvent.mouseDown(handleOf(container), { clientX: 200, clientY: 130 });
            fireEvent.mouseUp(svg);

            expect(bends).toEqual([]);
        });
    });

});
