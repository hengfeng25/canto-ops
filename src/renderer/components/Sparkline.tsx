import React, { useId } from 'react';

interface SparklineProps {
  values: number[];
  max?: number;
  width?: number;
  height?: number;
  stroke: string;
  label?: string;
}

/** Crisp minimalist telemetry sparkline (Linear / Raycast style) */
export const Sparkline: React.FC<SparklineProps> = ({
  values,
  max = 100,
  width = 112,
  height = 28,
  stroke,
  label,
}) => {
  const gradId = useId().replace(/:/g, '');
  const clean = values.length > 0 ? values : [0];
  const points = clean.length === 1 ? [clean[0], clean[0]] : clean;
  const padY = 4;
  const innerH = height - padY * 2;
  const step = width / Math.max(1, points.length - 1);

  const coords = points.map((v, i) => {
    const clamped = Math.max(0, Math.min(max, Number.isFinite(v) ? v : 0));
    const x = i * step;
    const y = padY + innerH * (1 - clamped / Math.max(1, max));
    return { x, y };
  });

  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${width.toFixed(1)} ${height} L 0 ${height} Z`;
  const last = coords[coords.length - 1];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="overflow-visible"
      aria-label={label}
    >
      <defs>
        <linearGradient id={`spark-${gradId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#spark-${gradId})`} />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      {last && (
        <circle
          cx={last.x}
          cy={last.y}
          r="2.4"
          fill={stroke}
          style={{ filter: `drop-shadow(0 0 4px ${stroke})` }}
        />
      )}
    </svg>
  );
};
