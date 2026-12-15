import { useRef } from 'react';

// A rotary knob. Drag up/down (or use the arrow keys) to turn it; double-click
// to reset. `value` runs from min to max; the arc starts from `origin`.
export function Knob({
  label,
  value,
  onChange,
  min = -1,
  max = 1,
  origin = 0,
  resetTo = 0,
  color = 'var(--pink)',
  size = 40,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  origin?: number;
  resetTo?: number;
  color?: string;
  size?: number;
}) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const toAngle = (v: number) => -135 + ((v - min) / (max - min)) * 270;

  const r = size / 2 - 4;
  const c = size / 2;
  const arc = (a0: number, a1: number) => {
    const p = (a: number) => {
      const rad = ((a - 90) * Math.PI) / 180;
      return `${c + r * Math.cos(rad)} ${c + r * Math.sin(rad)}`;
    };
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
    const sweep = a1 > a0 ? 1 : 0;
    return `M ${p(a0)} A ${r} ${r} 0 ${large} ${sweep} ${p(a1)}`;
  };
  const angle = toAngle(value);

  return (
    <div className="knob" title={`${label}: double-click to reset`}>
      <svg
        width={size}
        height={size}
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(value * 100) / 100}
        tabIndex={0}
        onPointerDown={(e) => {
          (e.target as Element).setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, v: value };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const dv = ((drag.current.y - e.clientY) / 150) * (max - min);
          onChange(clamp(drag.current.v + dv));
        }}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => onChange(resetTo)}
        onKeyDown={(e) => {
          const step = (max - min) / 20;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(clamp(value + step));
          if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(clamp(value - step));
        }}
      >
        <path d={arc(-135, 135)} stroke="var(--line)" strokeWidth={4} fill="none" strokeLinecap="round" />
        {Math.abs(angle - toAngle(origin)) > 0.5 && (
          <path d={arc(toAngle(origin), angle)} stroke={color} strokeWidth={4} fill="none" strokeLinecap="round" />
        )}
        <line
          x1={c}
          y1={c}
          x2={c + (r - 6) * Math.cos(((angle - 90) * Math.PI) / 180)}
          y2={c + (r - 6) * Math.sin(((angle - 90) * Math.PI) / 180)}
          stroke="var(--text)"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
      </svg>
      <span>{label}</span>
    </div>
  );
}
