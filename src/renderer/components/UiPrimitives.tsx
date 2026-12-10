import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useSpring } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';
import clsx from 'clsx';

/** Smooth Apple/Magic UI spring-rolled number display */
export const AnimatedNumber: React.FC<{
  value: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}> = ({ value, decimals = 0, suffix = '', className }) => {
  const spring = useSpring(value, { stiffness: 120, damping: 22, mass: 0.7 });
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    spring.set(value);
  }, [value, spring]);

  useEffect(() => {
    return spring.on('change', (latest) => {
      setDisplay(latest);
    });
  }, [spring]);

  return (
    <span className={clsx('font-mono-ui', className)}>
      {Number.isFinite(display) ? display.toFixed(decimals) : '0'}
      {suffix}
    </span>
  );
};

/** Tactile Apple/Linear Spring Toggle Switch (replaces raw browser checkbox) */
export const CantoSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}> = ({ checked, onChange, disabled = false, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    disabled={disabled}
    onClick={() => !disabled && onChange(!checked)}
    className={clsx(
      'relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border p-0.5 transition-colors cursor-pointer disabled:opacity-40',
      checked ? 'border-amber-400/50 bg-amber-500/30' : 'border-[var(--border-strong)] bg-[var(--bg-input)]',
    )}
  >
    <motion.span
      layout
      transition={{ type: 'spring', stiffness: 520, damping: 32 }}
      className={clsx(
        'block h-4 w-4 rounded-full shadow-sm',
        checked ? 'ml-auto bg-[#e8b366] shadow-[0_0_10px_rgba(232,179,102,0.75)]' : 'mr-auto bg-slate-400/75',
      )}
    />
  </button>
);

/** Custom Frosted Glass Select Menu (eliminates white native OS dropdown flash in Dark Mode) */
export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  hint?: string;
}

export function CantoSelect<T extends string = string>({
  value,
  options,
  onChange,
  className,
  placeholder,
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (val: T) => void;
  className?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  const current = options.find((o) => o.value === value);

  return (
    <div ref={rootRef} className={clsx('relative', className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="canto-input flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs cursor-pointer"
      >
        <span className="truncate">{current?.label ?? placeholder ?? value}</span>
        <ChevronDown className={clsx('h-3.5 w-3.5 shrink-0 opacity-60 transition-transform', open && 'rotate-180')} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-60 overflow-y-auto rounded-xl border p-1"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-elevated)',
              backdropFilter: 'blur(22px)',
            }}
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className="canto-row flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs cursor-pointer"
                  style={{
                    color: active ? 'var(--accent-gold)' : 'var(--text-primary)',
                    background: active ? 'rgba(232, 179, 102, 0.12)' : undefined,
                  }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{opt.label}</div>
                    {opt.hint && <div className="truncate text-[10.5px] opacity-55">{opt.hint}</div>}
                  </div>
                  {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Tactile Segmented Control with Shared-Element Spring Pill */
export function CantoSegmented<T extends string>({
  groupId,
  value,
  options,
  onChange,
}: {
  groupId: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (val: T) => void;
}) {
  return (
    <div
      className="inline-flex rounded-xl border p-1"
      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className="relative rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            style={{ color: active ? 'var(--text-primary)' : 'var(--text-secondary)' }}
          >
            {active && (
              <motion.span
                layoutId={`seg-${groupId}`}
                transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                className="pointer-events-none absolute inset-0 rounded-lg border"
                style={{
                  background: 'linear-gradient(135deg, rgba(132, 165, 219, 0.18), rgba(232, 179, 102, 0.18))',
                  borderColor: 'var(--border-accent)',
                }}
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Semantic Status Badge (restrained editorial pill with live glowing dot) */
export const StatusPill: React.FC<{
  state: string;
  label?: string;
}> = ({ state, label }) => {
  const isOk = state === 'running' || state === 'connected' || state === 'ok' || state === 'passed';
  const isWarn = state === 'restarting' || state === 'degraded' || state === 'connecting' || state === 'warning';
  const color = isOk ? 'var(--accent-emerald)' : isWarn ? 'var(--accent-amber)' : 'var(--accent-coral)';
  const bg = isOk
    ? 'rgba(52, 211, 153, 0.11)'
    : isWarn
    ? 'rgba(245, 158, 11, 0.12)'
    : 'rgba(251, 113, 133, 0.11)';
  const border = isOk
    ? 'rgba(52, 211, 153, 0.28)'
    : isWarn
    ? 'rgba(245, 158, 11, 0.32)'
    : 'rgba(251, 113, 133, 0.28)';

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
      style={{ color, background: bg, borderColor: border }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: color, boxShadow: isOk ? `0 0 8px ${color}` : undefined }}
      />
      <span className="font-mono-ui">{label ?? state}</span>
    </span>
  );
};
