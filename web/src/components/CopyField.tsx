import { useState } from 'react';

/** Read-only text (one line or a textarea) with a copy button; clicking the field selects all of it. */
export function CopyField({ label, value, rows, placeholder, onChange, extra }: {
  label: string; value: string; rows?: number; placeholder?: string;
  /** editable field (still with the copy button) */
  onChange?: (v: string) => void;
  extra?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard denied: the field can still be selected by hand */ }
  };
  const common = {
    className: 'input copy-input', value, placeholder, readOnly: !onChange,
    onFocus: onChange ? undefined : (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => e.currentTarget.select(),
  };
  return (
    <div className="copy-field">
      <div className="copy-head">
        <span className="eyebrow">{label}</span>
        <span className="spacer" />
        {extra}
        <button className="btn btn-small" disabled={!value} onClick={copy}>{copied ? 'Zkopírováno ✓' : 'Kopírovat'}</button>
      </div>
      {rows
        ? <textarea {...common} rows={rows} onChange={onChange && ((e) => onChange(e.target.value))} />
        : <input {...common} onChange={onChange && ((e) => onChange(e.target.value))} />}
    </div>
  );
}
