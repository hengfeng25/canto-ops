import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import clsx from 'clsx';

interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  delay?: number;
  hoverable?: boolean;
  /** Enables the subtle traveling 1px top border beam for primary hero surfaces */
  heroBeam?: boolean;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  className,
  title,
  subtitle,
  rightSlot,
  delay = 0,
  hoverable = false,
  heroBeam = false,
}) => {
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }, []);

  return (
    <motion.section
      initial={{ opacity: 0, y: 14, scale: 0.986 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.34, delay, ease: [0.22, 1, 0.36, 1] }}
      whileHover={hoverable ? { y: -2 } : undefined}
      onMouseMove={handleMouseMove}
      className={clsx('glass-card overflow-hidden rounded-2xl p-4', className)}
    >
      {heroBeam && <div className="hero-border-beam" aria-hidden="true" />}
      <div className="glass-spotlight" aria-hidden="true" />
      <div className="relative z-10 flex h-full flex-col">
        {(title || rightSlot) && (
          <div className="mb-3.5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              {title && (
                <h3
                  className="text-[13.5px] font-semibold tracking-[-0.01em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="mt-0.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  {subtitle}
                </p>
              )}
            </div>
            {rightSlot && <div className="shrink-0">{rightSlot}</div>}
          </div>
        )}
        {children}
      </div>
    </motion.section>
  );
};
