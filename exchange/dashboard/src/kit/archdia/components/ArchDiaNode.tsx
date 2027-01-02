import type { MouseEvent } from 'react';
import { BOX_FONT_SIZE, BOX_RADIUS } from '@kiao-dashboard-kit/diagram-shared';
import type { ComponentPosition, DiagramComponent } from '../lib/archdia-model';
import {
    estimateNodeWidth, getNodeHeight,
    CLASS_HEADER_HEIGHT, CLASS_MEMBER_LINE_HEIGHT, CLASS_SECTION_PAD, CLASS_MIN_SECTION_HEIGHT,
} from '../lib/component-sizing';
import { MultilineText, getMoscowInfo, visibleStereotype } from './ArchDiaText';

const COMPONENT_STEREOTYPE_FONT_SIZE = 14;
const CLASS_MEMBER_FONT_SIZE = 12;
const STICK_FIGURE_R = 6;
const QUEUE_RX = 8;
const SHAPE_HEIGHT = 40;

/** Map PlantUML visibility characters to display symbols. */
function visSymbol(v?: string): string {
    if (v === '+') return '+';
    if (v === '-') return '\u2013'; // en-dash for private
    if (v === '#') return '#';
    if (v === '~') return '~';
    return '';
}

/** Render a list of class members (properties or methods) starting at a given Y. */
function renderMemberList(
    members: DiagramComponent['members'],
    startY: number,
    textPadLeft: number,
    keyPrefix: string,
) {
    if (!members || members.length === 0) return null;
    return members.map((m, i) => (
        <text
            key={`${keyPrefix}-${i}`}
            x={textPadLeft}
            y={startY + CLASS_SECTION_PAD / 2 + i * CLASS_MEMBER_LINE_HEIGHT + CLASS_MEMBER_LINE_HEIGHT / 2}
            fontSize={CLASS_MEMBER_FONT_SIZE}
            dominantBaseline="central"
            className={`archdia-class-member${m.isStatic ? ' archdia-class-member-static' : ''}${m.isAbstract ? ' archdia-class-member-abstract' : ''}`}
        >
            {m.visibility && (
                <tspan className="archdia-class-visibility">{visSymbol(m.visibility)} </tspan>
            )}
            {m.text}
        </text>
    ));
}

/** Render the compartments of a UML class node. */
function renderClassContents(comp: DiagramComponent, pos: ComponentPosition, w: number, h: number, stereotype?: string) {
    const moscowInfo = getMoscowInfo(comp.stereotype);
    const members = comp.members || [];
    const properties = members.filter(m => m.kind === 'property');
    const methods = members.filter(m => m.kind === 'method');
    const isEnum = comp.type?.toLowerCase() === 'enum';
    const cx = pos.x + w / 2;
    const textPadLeft = pos.x + 10;

    const headerH = CLASS_HEADER_HEIGHT;
    const propsY = pos.y + headerH;
    const propsH = properties.length > 0
        ? properties.length * CLASS_MEMBER_LINE_HEIGHT + CLASS_SECTION_PAD
        : (isEnum ? 0 : CLASS_MIN_SECTION_HEIGHT);
    const methodsY = propsY + propsH;

    const hasPropertiesComp = properties.length > 0 || !isEnum;
    const hasMethodsComp = methods.length > 0 || !isEnum;

    return (
        <>
            {/* Outer box */}
            <rect
                x={pos.x} y={pos.y} width={w} height={h}
                rx={BOX_RADIUS} ry={BOX_RADIUS}
                className="archdia-component-box"
            />

            {/* Header: stereotype + name */}
            {stereotype && (
                <text
                    x={cx} y={pos.y + 12}
                    textAnchor="middle" dominantBaseline="central"
                    fontSize={COMPONENT_STEREOTYPE_FONT_SIZE}
                    className="archdia-component-stereotype"
                >
                    {`\u00ab${stereotype}\u00bb`}
                </text>
            )}
            <text
                x={cx} y={pos.y + (stereotype ? 26 : headerH / 2)}
                textAnchor="middle" dominantBaseline="central"
                fontSize={BOX_FONT_SIZE}
                className="archdia-component-label"
                fontWeight="bold"
            >
                {moscowInfo && (
                    <tspan className="archdia-moscow-prefix">
                        <title>{moscowInfo.title}</title>
                        {moscowInfo.char + ' '}
                    </tspan>
                )}
                {comp.name}
            </text>

            {hasPropertiesComp && (
                <>
                    {/* Separator: header → properties */}
                    <line
                        x1={pos.x} y1={propsY} x2={pos.x + w} y2={propsY}
                        className="archdia-class-separator"
                    />
                    {renderMemberList(properties, propsY, textPadLeft, 'prop')}
                </>
            )}

            {hasMethodsComp && (
                <>
                    {/* Separator: properties → methods */}
                    <line
                        x1={pos.x} y1={methodsY} x2={pos.x + w} y2={methodsY}
                        className="archdia-class-separator"
                    />
                    {renderMemberList(methods, methodsY, textPadLeft, 'meth')}
                </>
            )}
        </>
    );
}

function renderIconShape(type: string | undefined, cx: number, y: number) {
    const baseClass = 'archdia-component-shape';
    if (type === 'database') {
        // Database is a cylinder. Let's make it fixed width (e.g. 50) and centered.
        const dbW = 50;
        const dbX = cx - dbW / 2;
        return (
            <g className="archdia-shape-database">
                <path d={`M ${dbX} ${y + 12} L ${dbX} ${y + SHAPE_HEIGHT - 6} A ${dbW / 2} 6 0 0 0 ${dbX + dbW} ${y + SHAPE_HEIGHT - 6} L ${dbX + dbW} ${y + 12}`} className={baseClass} />
                <ellipse cx={cx} cy={y + SHAPE_HEIGHT - 6} rx={dbW / 2} ry="6" className={baseClass} fillOpacity="0" />
                <ellipse cx={cx} cy={y + 12} rx={dbW / 2} ry="6" className={baseClass} />
            </g>
        );
    } else if (type === 'actor') {
        // Actor is naturally centered because it's drawn relative to cx
        const actorCy = y + STICK_FIGURE_R + 5;
        return (
            <g className="archdia-shape-actor">
                <circle cx={cx} cy={actorCy} r={STICK_FIGURE_R} className={baseClass} />
                <line x1={cx} y1={actorCy + STICK_FIGURE_R} x2={cx} y2={actorCy + STICK_FIGURE_R + 15} className={baseClass} />
                <line x1={cx - 12} y1={actorCy + STICK_FIGURE_R + 5} x2={cx + 12} y2={actorCy + STICK_FIGURE_R + 5} className={baseClass} />
                <line x1={cx} y1={actorCy + STICK_FIGURE_R + 15} x2={cx - 10} y2={actorCy + STICK_FIGURE_R + 25} className={baseClass} />
                <line x1={cx} y1={actorCy + STICK_FIGURE_R + 15} x2={cx + 10} y2={actorCy + STICK_FIGURE_R + 25} className={baseClass} />
            </g>
        );
    } else if (type === 'queue') {
        const qW = 60;
        const qX = cx - qW / 2;
        const qRy = (SHAPE_HEIGHT - 10) / 2;
        const qY = y + 5;
        // Closed path: top-left → top-right → arc right cap → bottom-right → bottom-left → arc left cap → close
        const bodyPath = `M ${qX + QUEUE_RX} ${qY} L ${qX + qW - QUEUE_RX} ${qY} A ${QUEUE_RX} ${qRy} 0 0 1 ${qX + qW - QUEUE_RX} ${qY + qRy * 2} L ${qX + QUEUE_RX} ${qY + qRy * 2} A ${QUEUE_RX} ${qRy} 0 0 1 ${qX + QUEUE_RX} ${qY} Z`;
        return (
            <g className="archdia-shape-queue">
                <path d={bodyPath} className={baseClass} />
                <ellipse cx={qX + QUEUE_RX} cy={qY + qRy} rx={QUEUE_RX} ry={qRy} className={baseClass} fillOpacity="0" />
                <ellipse cx={qX + qW - QUEUE_RX} cy={qY + qRy} rx={QUEUE_RX} ry={qRy} className={baseClass} fillOpacity="0" />
            </g>
        );
    } else if (type === 'cloud') {
        const cW = 60;
        const cX = cx - cW / 2;
        return (
            <g className="archdia-shape-cloud">
                <path d={`M ${cX + cW * 0.3} ${y + SHAPE_HEIGHT} Q ${cX + cW * 0.1} ${y + SHAPE_HEIGHT} ${cX + cW * 0.1} ${y + SHAPE_HEIGHT * 0.7} Q ${cX} ${y + SHAPE_HEIGHT * 0.4} ${cX + cW * 0.3} ${y + SHAPE_HEIGHT * 0.3} Q ${cX + cW * 0.4} ${y} ${cX + cW * 0.6} ${y + SHAPE_HEIGHT * 0.1} Q ${cX + cW * 0.8} ${y} ${cX + cW * 0.9} ${y + SHAPE_HEIGHT * 0.3} Q ${cX + cW} ${y + SHAPE_HEIGHT * 0.5} ${cX + cW * 0.9} ${y + SHAPE_HEIGHT * 0.8} Q ${cX + cW * 0.8} ${y + SHAPE_HEIGHT} ${cX + cW * 0.7} ${y + SHAPE_HEIGHT} Z`} className={baseClass} />
            </g>
        );
    } else if (type === 'storage') {
        const skew = 10;
        const sW = 60;
        const sX = cx - sW / 2;
        return (
            <g className="archdia-shape-storage">
                <polygon points={`${sX + skew},${y + 5} ${sX + sW},${y + 5} ${sX + sW - skew},${y + SHAPE_HEIGHT - 5} ${sX},${y + SHAPE_HEIGHT - 5}`} className={baseClass} />
            </g>
        );
    } else if (type === 'collections') {
        const colW = 50;
        const colX = cx - colW / 2;
        return (
            <g className="archdia-shape-collections">
                <rect x={colX + 5} y={y} width={colW - 5} height={SHAPE_HEIGHT - 8} rx={BOX_RADIUS} ry={BOX_RADIUS} className={baseClass} />
                <rect x={colX} y={y + 8} width={colW - 5} height={SHAPE_HEIGHT - 8} rx={BOX_RADIUS} ry={BOX_RADIUS} className={baseClass} />
            </g>
        );
    } else if (type === 'folder') {
        const fW = 50;
        const fX = cx - fW / 2;
        const tabW = 20;
        return (
            <g className="archdia-shape-folder">
                <path d={`M ${fX} ${y + 8} L ${fX} ${y + SHAPE_HEIGHT} L ${fX + fW} ${y + SHAPE_HEIGHT} L ${fX + fW} ${y + 8} L ${fX + tabW + 6} ${y + 8} L ${fX + tabW} ${y} L ${fX} ${y} Z`} className={baseClass} />
            </g>
        );
    } else if (type === 'artifact') {
        const aW = 40;
        const aX = cx - aW / 2;
        const fold = 10;
        return (
            <g className="archdia-shape-artifact">
                <path d={`M ${aX} ${y} L ${aX + aW - fold} ${y} L ${aX + aW} ${y + fold} L ${aX + aW} ${y + SHAPE_HEIGHT} L ${aX} ${y + SHAPE_HEIGHT} Z`} className={baseClass} />
                <path d={`M ${aX + aW - fold} ${y} L ${aX + aW - fold} ${y + fold} L ${aX + aW} ${y + fold}`} className={baseClass} fillOpacity="0" />
            </g>
        );
    } else if (type === 'boundary') {
        // boundary is naturally centered
        return (
            <g className="archdia-shape-boundary">
                <circle cx={cx + 10} cy={y + SHAPE_HEIGHT / 2} r={SHAPE_HEIGHT / 2 - 5} className={baseClass} fillOpacity="0" />
                <line x1={cx + 10 - (SHAPE_HEIGHT / 2 - 5)} y1={y + SHAPE_HEIGHT / 2} x2={cx - 10} y2={y + SHAPE_HEIGHT / 2} className={baseClass} />
                <line x1={cx - 10} y1={y + 5} x2={cx - 10} y2={y + SHAPE_HEIGHT - 5} className={baseClass} />
            </g>
        );
    } else if (type === 'control') {
        // control is naturally centered
        return (
            <g className="archdia-shape-control">
                <circle cx={cx} cy={y + SHAPE_HEIGHT / 2 + 5} r={SHAPE_HEIGHT / 2 - 10} className={baseClass} />
                <line x1={cx} y1={y + SHAPE_HEIGHT / 2 - 5} x2={cx} y2={y} className={baseClass} />
                <polygon points={`${cx},${y - 4} ${cx - 4},${y + 4} ${cx + 4},${y + 4}`} className={baseClass} fill="currentColor" />
            </g>
        );
    } else if (type === 'entity') {
        const eW = 50;
        const eX = cx - eW / 2;
        return (
            <g className="archdia-shape-entity">
                <rect x={eX} y={y + 5} width={eW} height={SHAPE_HEIGHT - 10} rx={BOX_RADIUS} ry={BOX_RADIUS} className={baseClass} />
                <line x1={eX + 5} y1={y + SHAPE_HEIGHT} x2={eX + eW - 5} y2={y + SHAPE_HEIGHT} className={baseClass} />
            </g>
        );
    }
    return null;
}

interface ArchDiaNodeProps {
    id: string;
    comp: DiagramComponent;
    pos: ComponentPosition;
    hasDescription: boolean;
    isDraggable: boolean;
    isEditable: boolean;
    selected: boolean;
    onSelect?: (id: string) => void;
    onMouseDown: (id: string, e: MouseEvent) => void;
    onMouseUp: (id: string, e: MouseEvent) => void;
}

export function ArchDiaNode({
    id, comp, pos, hasDescription, isDraggable, isEditable, selected, onSelect, onMouseDown, onMouseUp,
}: ArchDiaNodeProps) {
    const stereotype = visibleStereotype(comp.stereotype);
    const w = estimateNodeWidth(comp.name, comp.members, stereotype);
    const h = getNodeHeight(comp.type, comp.members, comp.name);
    const cx = pos.x + w / 2;
    const hasMembers = Boolean(comp.members?.length);
    const select = hasMembers ? undefined : onSelect;
    const icon = hasMembers ? null : renderIconShape(comp.type?.toLowerCase(), cx, pos.y);

    return (
        <g
            className={`archdia-component${comp.external ? ' archdia-component-external' : ''}${comp.stereotype ? ` archdia-component-${comp.stereotype}` : ''}${isDraggable ? ' archdia-draggable' : ''}${isEditable ? ' archdia-editable' : ''}`}
            data-archdia-id={hasDescription ? id : undefined}
            tabIndex={hasDescription || select ? 0 : undefined}
            role={select ? 'button' : undefined}
            aria-label={select ? comp.name : undefined}
            aria-pressed={select ? selected : undefined}
            onClick={select && (() => select(id))}
            onKeyDown={select && (event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    select(id);
                }
            })}
            onMouseDown={isDraggable || (isEditable && !hasMembers) ? (e) => onMouseDown(id, e) : undefined}
            onMouseUp={isDraggable || isEditable ? (e) => onMouseUp(id, e) : undefined}
        >
            <rect x={pos.x} y={pos.y} width={w} height={h} fill="transparent" />
            {hasMembers ? renderClassContents(comp, pos, w, h, stereotype) : (
                <>
                    {icon ?? (
                        <rect
                            x={pos.x} y={pos.y} width={w} height={h}
                            rx={BOX_RADIUS} ry={BOX_RADIUS}
                            className="archdia-component-box"
                        />
                    )}
                    {stereotype && (
                        <text
                            x={cx}
                            y={pos.y + (icon ? SHAPE_HEIGHT + 5 : h / 2 - 8)}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={COMPONENT_STEREOTYPE_FONT_SIZE}
                            fill="currentColor"
                            className="archdia-component-stereotype"
                        >
                            <MultilineText text={`«${stereotype}»`} x={cx} lineHeight={COMPONENT_STEREOTYPE_FONT_SIZE * 1.2} centerVertically={true} />
                        </text>
                    )}
                    <text
                        x={cx}
                        y={pos.y + (icon ? SHAPE_HEIGHT + 15 : h / 2 + (stereotype ? 8 : 0))}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={BOX_FONT_SIZE}
                        className="archdia-component-label"
                    >
                        <MultilineText text={comp.name} x={cx} lineHeight={BOX_FONT_SIZE * 1.2} centerVertically={true} moscowInfo={getMoscowInfo(comp.stereotype)} />
                    </text>
                </>
            )}
        </g>
    );
}
