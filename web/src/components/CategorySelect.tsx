import { useQuery } from '@tanstack/react-query';
import { api, type CategoryGroup } from '../lib/api';

export function useCategories() {
  return useQuery({ queryKey: ['categories'], queryFn: () => api.get<CategoryGroup[]>('/api/categories'), staleTime: 300_000 });
}

export function CategorySelect({
  value,
  onChange,
  label,
  includeIncome = false,
  placeholder = 'Choose a jar…',
}: {
  value: string;
  onChange: (id: string) => void;
  label: string;
  includeIncome?: boolean;
  placeholder?: string;
}) {
  const { data } = useCategories();
  return (
    <label className="field">
      <span className={label.startsWith('sr:') ? 'sr-only' : undefined}>{label.replace(/^sr:/, '')}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {(data ?? [])
          .filter((g) => includeIncome || !g.isIncome)
          .map((g) => (
            <optgroup key={g.id} label={g.name}>
              {g.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
    </label>
  );
}
