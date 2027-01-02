// The shape already conveys these roles in a decomposition.
const structuralStereotypes = ['zone', 'district', 'block', 'trust', 'deployable', 'app-service', 'app-function'];

export const getMoscowInfo = (s?: string) => {
    if (!s) return null;
    const lower = s.toLowerCase();
    if (lower === 'must') return { char: '🔴', title: 'Must' };
    if (lower === 'should') return { char: '🟠', title: 'Should' };
    if (lower === 'could') return { char: '🟡', title: 'Could' };
    if (lower === 'won\'t' || lower === 'wont') return { char: '⚪', title: "Won't" };
    return null;
};

export function visibleStereotype(stereotype?: string): string | undefined {
    if (!stereotype || structuralStereotypes.includes(stereotype.toLowerCase()) || getMoscowInfo(stereotype)) {
        return undefined;
    }
    return stereotype;
}

interface MultilineTextProps {
    text: string;
    x: number | string;
    lineHeight: number;
    centerVertically?: boolean;
    moscowInfo?: ReturnType<typeof getMoscowInfo>;
}

export function MultilineText({ text, x, lineHeight, centerVertically, moscowInfo }: MultilineTextProps) {
    if (!text) return null;
    const lines = text.split(/\\n|\n/);
    if (lines.length === 1) {
        if (moscowInfo) {
            return (
                <>
                    <tspan className="archdia-moscow-prefix">
                        <title>{moscowInfo.title}</title>
                        {moscowInfo.char + ' '}
                    </tspan>
                    {text}
                </>
            );
        }
        return <>{text}</>;
    }
    const offset = centerVertically ? -(lines.length - 1) * lineHeight / 2 : 0;
    return (
        <>
            {lines.map((line, i) => (
                <tspan key={i} x={x} dy={i === 0 ? offset : lineHeight}>
                    {i === 0 && moscowInfo && (
                        <tspan className="archdia-moscow-prefix">
                            <title>{moscowInfo.title}</title>
                            {moscowInfo.char + ' '}
                        </tspan>
                    )}
                    {line}
                </tspan>
            ))}
        </>
    );
}
