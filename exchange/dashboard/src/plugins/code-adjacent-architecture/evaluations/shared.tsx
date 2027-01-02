import { Select } from 'antd';
import { Tooltip, encodedDcmsLinkOf, resolveInternalLink } from '@kiao-dashboard-core';
import type { Architecture, Contract, Element, Proof, Rule } from './model';
import styles from './Evaluations.module.css';

export type ViewProps = { model: Architecture; root: string; selected?: Element; select: (id: string) => void };

export function Picker({ label, value, options, onChange, searchable }: {
    label: string; value: string; options: { value: string; label: string }[];
    onChange: (value: string) => void; searchable?: boolean;
}) {
    return <Tooltip title={<strong>{label}</strong>} trigger={['hover', 'focus']}>
        <Select aria-label={label} size="small" className={'kiao-form-control ' + styles.picker}
            showSearch={searchable ? { optionFilterProp: 'label' } : false}
            popupMatchSelectWidth={false} options={options.map(item => ({ ...item, title: '' }))}
            value={value} onChange={onChange} />
    </Tooltip>;
}

export function tone(value: string) {
    if (['allowed', 'conformant', 'verified', 'complete'].includes(value)) return 'success';
    if (['forbidden', 'incomplete', 'blocking', 'failed'].includes(value)) return 'danger';
    if (['review', 'partial', 'unverified', 'gap'].includes(value)) return 'attention';
    return 'info';
}

export function Status({ value }: { value: string }) {
    return <strong className={styles.status} style={{ color: 'var(--status-' + tone(value) + ')' }}>{value}</strong>;
}

export function Evidence({ root, proof }: { root: string; proof: Proof }) {
    const { file, line, pointer, specifier } = proof;
    const location = file + (line ? ':' + line : pointer ?? '');
    const link = file && !/(^\/|\\|(^|\/)\.\.(\/|$))/.test(file) && resolveInternalLink(encodedDcmsLinkOf(root + file));
    return <div className={styles.evidence}>
        {link ? <a href={link}>{location}</a> : location}
        {specifier && <> · {specifier}</>}
    </div>;
}

export function Policy({ rule }: { rule: Rule }) {
    return <div className={styles.line}>
        <b>{rule.id}</b> · {rule.from.join(', ')} {rule.within && <>within {rule.within} </>}
        → {rule.only ? 'only' : rule.deny ? 'deny' : 'allow'} {(rule.only ?? rule.deny ?? rule.allow)!.join(', ') || 'none'}
    </div>;
}

export function Call({ call, root }: { call: Contract; root: string }) {
    const observed = call.observed;
    return <div className={styles.line}>
        <Status value={call.status ?? 'declared'} /> {call.id} · {call.when}
        {call.route && <> · {call.route}</>}{call.origin && <> · {call.origin}</>}
        {call.detail && <div>{call.detail}</div>}
        {observed && <div>Observed {[observed.from, observed.to, observed.origin, observed.route].filter(Boolean).join(' · ')}</div>}
        {call.evidence?.map((proof, index) => <Evidence key={index} root={root} proof={proof} />)}
    </div>;
}
