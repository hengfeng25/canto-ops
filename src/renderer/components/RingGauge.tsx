import React from 'react';
import { motion } from 'framer-motion';

interface RingGaugeProps {
  percent: number;
  label: string;
  valueText: string;
  subText?: string;
  size?: number;
  tone?: 'gold' | 'periwinkle' | 'emerald' | 'coral';
}

export const RingGauge: React.FC<RingGaugeProps> = ({
  percent,
  label,
  valueText,
  subText,
  size = 112,
  tone = 'gold',
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const strokeColor =
    tone === 'coral'
      ? 'var(--accent-coral)'
      : tone === 'emerald'
      ? 'var(--accent-emerald)'
      : tone === 'periwinkle'
      ? 'var(--accent-periwinkle)'
      : 'var(--accent-gold)';

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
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
            stroke={strokeColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            initial={{ strokeDashoffset: c }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono-ui text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            {valueText}
          </span>
          {subText && (
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {subText}
            </span>
          )}
        </div>
      </div>
      <span className="mt-2 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </span>
    </div>
  );
};
