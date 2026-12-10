import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info' | 'warning';
  title: string;
  detail?: string;
}

interface ToastHostProps {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastHost: React.FC<ToastHostProps> = ({ items, onDismiss }) => {
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-88 flex-col gap-2.5">
      <AnimatePresence initial={false}>
        {items.map((item) => {
          const Icon =
            item.tone === 'success'
              ? CheckCircle2
              : item.tone === 'error' || item.tone === 'warning'
              ? AlertTriangle
              : Info;
          const accent =
            item.tone === 'success'
              ? 'var(--accent-emerald)'
              : item.tone === 'error'
              ? 'var(--accent-coral)'
              : item.tone === 'warning'
              ? 'var(--accent-amber)'
              : 'var(--accent-periwinkle)';

          return (
            <motion.div
              key={item.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.95 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="glass-card pointer-events-auto flex items-start gap-3 rounded-xl px-3.5 py-3"
              style={{ borderColor: accent }}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: accent }} />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {item.title}
                </div>
                {item.detail && (
                  <div className="mt-0.5 break-words text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    {item.detail}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(item.id)}
                className="rounded-md p-0.5 opacity-60 transition-opacity hover:opacity-100 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
