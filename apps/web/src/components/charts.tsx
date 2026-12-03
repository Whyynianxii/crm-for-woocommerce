'use client';

import React, { useState } from 'react';

export interface SeriesPoint {
  label: string;
  value: number;
  secondaryValue?: number;
  tooltip: string;
}

/**
 * Interactive SVG Area + Line chart for daily revenue & order trends.
 */
export function AreaTrendChart({
  points,
  height = 220,
  emptyLabel = 'No trend data available',
}: {
  points: SeriesPoint[];
  height?: number;
  emptyLabel?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-slate-200 text-xs text-slate-500">
        {emptyLabel}
      </div>
    );
  }

  const width = 680;
  const padX = 36;
  const padY = 24;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const maxVal = Math.max(1, ...points.map((p) => p.value));

  const coords = points.map((p, idx) => {
    const x = points.length === 1 ? padX + innerW / 2 : padX + (idx / (points.length - 1)) * innerW;
    const y = padY + innerH - (p.value / maxVal) * innerH;
    return { x, y, ...p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padY + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padY + innerH).toFixed(1)} Z`
      : '';

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        role="img"
        aria-label="Daily revenue trend chart"
      >
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padY + innerH * t;
          return (
            <line
              key={t}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
          );
        })}

        {coords.length > 1 ? <path d={areaPath} fill="url(#areaGrad)" /> : null}
        {coords.length > 1 ? (
          <path
            d={linePath}
            fill="none"
            stroke="#4f46e5"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        ) : null}

        {coords.map((c, idx) => (
          <g
            key={c.label}
            onMouseEnter={() => setHovered(idx)}
            onMouseLeave={() => setHovered(null)}
            className="cursor-pointer"
          >
            <circle
              cx={c.x}
              cy={c.y}
              r={hovered === idx ? 6 : 4}
              fill={hovered === idx ? '#312e81' : '#4f46e5'}
              stroke="#ffffff"
              strokeWidth="2"
            />
            <text x={c.x} y={height - 4} textAnchor="middle" className="fill-slate-400 text-[10px]">
              {points.length <= 10 || idx === 0 || idx === points.length - 1 || idx % 3 === 0
                ? c.label.slice(5)
                : ''}
            </text>
          </g>
        ))}
      </svg>

      {hovered !== null && coords[hovered] ? (
        <div className="mt-2 inline-flex items-center gap-2 rounded-md bg-slate-900 px-2.5 py-1 text-xs text-white">
          <span className="font-semibold">{coords[hovered].label}:</span>
          <span>{coords[hovered].tooltip}</span>
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-400">Hover any point to inspect daily totals.</p>
      )}
    </div>
  );
}

/**
 * Vertical SVG Bar Chart (ideal for Day-of-Week and Histogram buckets).
 */
export function VerticalBarChart({
  bars,
  height = 210,
  color = '#4f46e5',
}: {
  bars: SeriesPoint[];
  height?: number;
  color?: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const maxVal = Math.max(1, ...bars.map((b) => b.value));
  const width = 560;
  const padX = 24;
  const padTop = 20;
  const padBottom = 28;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const step = innerW / Math.max(1, bars.length);
  const barW = Math.min(48, step * 0.62);

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-label="Bar comparison chart"
      >
        {[0, 0.5, 1].map((t) => {
          const y = padTop + innerH * t;
          return (
            <line
              key={t}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
          );
        })}

        {bars.map((b, idx) => {
          const h = Math.max(b.value > 0 ? 4 : 0, (b.value / maxVal) * innerH);
          const x = padX + idx * step + (step - barW) / 2;
          const y = padTop + innerH - h;
          return (
            <g
              key={b.label}
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
              className="cursor-pointer"
            >
              <rect
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={6}
                fill={color}
                opacity={hovered === null || hovered === idx ? 0.92 : 0.45}
              />
              <text
                x={x + barW / 2}
                y={height - 8}
                textAnchor="middle"
                className="fill-slate-600 text-[11px] font-medium"
              >
                {b.label}
              </text>
              {b.secondaryValue !== undefined ? (
                <text
                  x={x + barW / 2}
                  y={Math.max(12, y - 5)}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px]"
                >
                  {b.secondaryValue}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>

      {hovered !== null && bars[hovered] ? (
        <div className="mt-2 inline-flex items-center gap-2 rounded-md bg-slate-900 px-2.5 py-1 text-xs text-white">
          <span className="font-semibold">{bars[hovered].label}:</span>
          <span>{bars[hovered].tooltip}</span>
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-400">Hover any bar for detailed metrics.</p>
      )}
    </div>
  );
}

/**
 * SVG Donut Ring Chart for customer lifecycle & segment breakdown.
 */
export function DonutChart({
  slices,
}: {
  slices: Array<{ label: string; value: number; color: string }>;
}) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  const size = 160;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 56;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;

  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="Donut chart"
      >
        <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#f1f5f9" strokeWidth="20" />
        {total > 0
          ? slices.map((s) => {
              const frac = s.value / total;
              const dash = frac * circumference;
              const el = (
                <circle
                  key={s.label}
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="20"
                  strokeDasharray={`${dash} ${circumference - dash}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${cx} ${cy})`}
                />
              );
              offset += dash;
              return el;
            })
          : null}
        <text x={cx} y={cy - 2} textAnchor="middle" className="fill-slate-900 text-lg font-bold">
          {total}
        </text>
        <text x={cx} y={cy + 14} textAnchor="middle" className="fill-slate-400 text-[10px]">
          total
        </text>
      </svg>

      <ul className="space-y-2 text-sm">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center gap-2.5">
            <span
              className="inline-block h-3 w-3 rounded-full"
              style={{ backgroundColor: s.color }}
            />
            <span className="text-slate-700">{s.label}</span>
            <span className="font-semibold text-slate-900">
              {s.value} ({total > 0 ? Math.round((s.value / total) * 100) : 0}%)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Horizontal Bar Chart for ranked leaderboards (Top Customers, Top Products).
 */
export function HorizontalBarChart({
  items,
}: {
  items: Array<{ label: string; value: number; valueLabel: string; color?: string }>;
}) {
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  const palette = [
    '#4f46e5',
    '#6366f1',
    '#7c3aed',
    '#0284c7',
    '#059669',
    '#10b981',
    '#d97706',
    '#f59e0b',
    '#64748b',
    '#94a3b8',
  ];

  if (items.length === 0) {
    return <p className="text-xs text-slate-500">No ranked data available.</p>;
  }

  return (
    <div className="space-y-2.5">
      {items.map((item, idx) => {
        const pct = Math.max(4, Math.round((item.value / maxVal) * 100));
        return (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="truncate font-medium text-slate-800">{item.label}</span>
              <span className="font-semibold text-slate-900">{item.valueLabel}</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${pct}%`,
                  backgroundColor: item.color ?? palette[idx % palette.length],
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
