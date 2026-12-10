import React from 'react';
import { motion } from 'framer-motion';
import { AnimatedNumber } from './UiPrimitives';

interface RingGaugeProps {
  percent: number;
  label: string;
  subText?: string;
  size?: number;
  tone?: 'gold' | 'periwinkle' | 'emerald' | 'coral';
}

export const RingGauge: React.FC<RingGaugeProps> = ({
  percent,
  label,
  subText,
  size = 108,
  tone = 'gold',
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const stroke = 7;
  const r = (size - stroke - 8) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const gradId = `rg-${tone}-${label.replace(/\s+/g, '')}`;

  const stops =
    tone === 'coral'
      ? ['#fb7185', '#e11d48']
      : tone === 'emerald'
      ? ['#5eead4', '#10b981']
      : tone === 'periwinkle'
      ? ['#93b8ee', '#56ccf2']
      : ['#f3ca86', '#d49342'];

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={stops[0]} />
              <stop offset="100%" stopColor={stops[1]} />
            </linearGradient>
          </defs>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r + 4}
            fill="none"
            stroke="var(--border-hairline)"
            strokeWidth={1}
            strokeDasharray="2 5"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--border-subtle)"
            strokeWidth={stroke}
          />
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            initial={{ strokeDashoffset: c }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 0.78, ease: [0.22, 1, 0.36, 1] }}
            style={{ filter: `drop-shadow(0 0 8px ${stops[0]}44)` }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <AnimatedNumber
            value={clamped}
            decimals={0}
            suffix="%"
            className="text-xl font-semibold tracking-tight"
          />
        </div>
      </div>
      <span className="mt-2 text-xs font-medium tracking-wide" style={{ color: 'var(--text-primary)' }}>
        {label}
      </span>
      {subText && (
        <span className="font-mono-ui mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          {subText}
        </span>
      )}
    </div>
  );
};
