// The rows of the transaction form: a labelled field row, a pick button
// for split lines and the amount box.
import { useEffect, useState } from 'react';
import { amountToInteger, currencyToAmount, integerToAmount } from '@actual-app/core/shared/util';
import { Icon } from '../../ui/icons';
import type { IconName } from '../../ui/icons';
import { Label, cx } from '../../ui/kit';

export function FieldRow({
  icon,
  label,
  value,
  placeholder,
  onClick,
  disabled,
  warn,
  testId,
}: {
  icon: IconName;
  label: string;
  value?: string | null;
  placeholder?: string;
  onClick: () => void;
  disabled?: boolean;
  warn?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className={cx('s-fieldrow', warn && 's-fieldrow-warn')}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      aria-label={`${label}: ${value || placeholder || ''}`}
    >
      <span className="s-fieldrow-icon"><Icon name={warn ? 'alert' : icon} size={17} /></span>
      <span className="s-fieldrow-label">{label}</span>
      <span className={cx('s-fieldrow-value', !value && 's-fieldrow-empty')}>{value || placeholder}</span>
      {!disabled && <Icon name="chevronRight" size={16} className="s-fieldrow-chevron" />}
    </button>
  );
}

export function PickButton({
  label,
  value,
  placeholder,
  onClick,
  disabled,
  icon,
  tone,
  testId,
}: {
  label: string;
  value?: string | null;
  placeholder?: string;
  onClick: () => void;
  disabled?: boolean;
  icon?: 'lock' | 'check';
  tone?: 'volt';
  testId?: string;
}) {
  return (
    <button type="button" className={cx('s-pickbtn', !value && 's-pickbtn-empty')} onClick={onClick} disabled={disabled} data-testid={testId} aria-label={`${label}: ${value || placeholder || ''}`}>
      <Label>{label}</Label>
      <span className={cx('s-pickbtn-value', tone && `t-${tone}`)}>
        {icon && <Icon name={icon} size={13} />}
        {value || placeholder}
      </span>
    </button>
  );
}

// Amounts are typed as positive numbers; the sign comes from the type.
export function AmountField({
  value,
  sign,
  onChange,
  disabled,
  tone = 'text',
  compact,
  testId,
  autoFocus,
  label = 'Amount',
}: {
  label?: string;
  value: number;
  sign: number;
  onChange: (amount: number) => void;
  disabled?: boolean;
  tone?: 'text' | 'volt' | 'wire';
  compact?: boolean;
  testId?: string;
  autoFocus?: boolean;
}) {
  const shown = value === 0 ? '' : String(integerToAmount(Math.abs(value)));
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);
  const commit = () => {
    setFocused(false);
    const parsed = text.trim() === '' ? 0 : currencyToAmount(text);
    if (parsed == null || Number.isNaN(parsed)) {
      setText(shown);
      return;
    }
    const next = sign * Math.abs(amountToInteger(parsed));
    if (next !== value) onChange(next);
  };
  return (
    <input
      className={cx(compact ? 's-input' : 's-amount-input', `t-${tone}`)}
      inputMode="decimal"
      placeholder="0.00"
      aria-label={label}
      value={text}
      disabled={disabled}
      autoFocus={autoFocus}
      data-testid={testId}
      onFocus={() => setFocused(true)}
      onChange={e => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}
