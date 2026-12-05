export function MiniJar({ fillPct, color, over = false, size = 22 }: { fillPct: number; color: string; over?: boolean; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={`mini-jar ${over ? 'over' : ''}`}
      style={{ width: size, height: Math.round(size * 1.18) }}
    >
      <span style={{ height: `${over ? 0 : fillPct}%`, background: color }} />
    </span>
  );
}
