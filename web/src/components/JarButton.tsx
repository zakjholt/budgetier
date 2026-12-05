import { useState } from 'react';
import { Icon } from './Icon';
import { JarPicker, type Suggestion } from './JarPicker';
import { MiniJar } from './MiniJar';
import { useJars } from '../lib/jars';

/** A field-like button showing the chosen jar; tapping it opens the jar picker. */
export function JarButton({
  value,
  onChange,
  label,
  amount,
  month,
  title,
  subtitle,
  suggestion,
  payeeName,
}: {
  value: string;
  onChange: (id: string) => void;
  label: string;
  amount: number;
  month: string;
  title: string;
  subtitle?: string;
  suggestion?: Suggestion | null;
  payeeName?: string;
}) {
  const [open, setOpen] = useState(false);
  const { jars } = useJars(month, { income: amount > 0 });
  const jar = jars.find((j) => j.id === value);
  return (
    <>
      <button type="button" className="jar-btn" aria-label={`${label}: ${jar?.name ?? 'none chosen'}`} onClick={() => setOpen(true)}>
        {jar ? (
          <>
            <MiniJar fillPct={jar.fillPct} color={jar.color} over={jar.balance != null && jar.balance < 0} size={18} />
            <span className="name">{jar.name}</span>
          </>
        ) : (
          <span className="placeholder">Choose a jar…</span>
        )}
        <Icon name="chevron" size={14} />
      </button>
      <JarPicker
        open={open}
        onClose={() => setOpen(false)}
        onPick={(j) => {
          onChange(j.id);
          setOpen(false);
        }}
        title={title}
        subtitle={subtitle}
        amount={amount}
        month={month}
        suggestion={suggestion}
        payeeName={payeeName}
        selectedId={value}
      />
    </>
  );
}
