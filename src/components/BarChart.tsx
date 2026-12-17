// Single-series column chart: one blue hue, thin rounded data-ends on a
// baseline, recessive axis, per-bar hover/tap tooltip, and a hidden table for
// screen readers. One series, so no legend.

import { useState } from "react";

export type Bar = { key: string; label: string; value: number; tip: string };

export default function BarChart({ bars, height = 160, title }: { bars: Bar[]; height?: number; title: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...bars.map((b) => b.value));
  // Label every bar when few; otherwise every ~7th so labels never collide.
  const step = bars.length <= 8 ? 1 : Math.ceil(bars.length / 7);

  return (
    <figure>
      <div className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
        <div className="absolute inset-x-0 bottom-0 border-t border-slate-200" />
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {bars.map((b, i) => (
            <button
              key={b.key}
              type="button"
              aria-label={b.tip}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onClick={() => setHover(i)}
              className="group relative flex h-full flex-1 items-end justify-center outline-none"
            >
              <span
                className={`block w-full max-w-10 rounded-t-[4px] transition-colors ${
                  hover === i ? "bg-brand-800" : "bg-brand-600"
                } ${b.value === 0 ? "opacity-0" : ""}`}
                style={{ height: `${(b.value / max) * 100}%`, minHeight: b.value ? 2 : 0 }}
              />
            </button>
          ))}
        </div>
        {hover !== null && (
          <div
            className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white shadow"
            style={{ left: `${((hover + 0.5) / bars.length) * 100}%` }}
          >
            {bars[hover].tip}
          </div>
        )}
      </div>
      <div className="mt-1.5 flex gap-[2px] text-[11px] text-slate-500">
        {bars.map((b, i) => (
          <span key={b.key} className="flex-1 truncate text-center">{i % step === 0 ? b.label : ""}</span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {bars.map((b) => (
            <tr key={b.key}><td>{b.tip}</td></tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
