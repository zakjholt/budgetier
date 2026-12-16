// The home's address, with suggestions under the box while typing. Picking
// one fills in the whole address; typing it all by hand still works.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { suggestAddresses, type Suggestion } from '../../homevalues/addressSearch';
import { Field, Input } from '../../ui/kit';

const WAIT = 300;

export function AddressInput({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint: string }) {
  const { t } = useTranslation();
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [focused, setFocused] = useState(false);
  // Only text that was typed is searched; a picked address isn't searched again.
  const typed = useRef<string | null>(null);

  useEffect(() => {
    const text = typed.current;
    if (text === null || text !== value) {
      setSuggestions([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void suggestAddresses(text).then(found => {
        if (live && typed.current === text) setSuggestions(found);
      });
    }, WAIT);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [value]);

  const pick = (s: Suggestion) => {
    typed.current = null;
    setSuggestions([]);
    onChange(s.label);
  };

  return (
    <div className="s-address">
      <Field label={t('Address')} hint={hint}>
        <Input
          value={value}
          onChange={e => {
            typed.current = e.target.value;
            onChange(e.target.value);
          }}
          onFocus={() => setFocused(true)}
          // Leave time for a tap on a suggestion to land.
          onBlur={() => setTimeout(() => setFocused(false), 200)}
          onKeyDown={e => {
            if (e.key === 'Escape') setSuggestions([]);
          }}
          placeholder="123 Main St, Austin, TX 78701"
          autoComplete="off"
          role="combobox"
          aria-expanded={focused && suggestions.length > 0}
          aria-autocomplete="list"
          data-testid="home-address"
        />
      </Field>
      {focused && suggestions.length > 0 && (
        <ul className="s-suggest" role="listbox" aria-label={t('Suggested addresses')} data-testid="home-address-suggestions">
          {suggestions.map(s => (
            <li key={s.label} role="option" aria-selected={false}>
              <button
                type="button"
                // Picks before the box loses focus.
                onMouseDown={e => e.preventDefault()}
                onClick={() => pick(s)}
              >
                <span className="s-suggest-label">{s.label}</span>
                {s.detail && <span className="s-suggest-detail">{s.detail}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
