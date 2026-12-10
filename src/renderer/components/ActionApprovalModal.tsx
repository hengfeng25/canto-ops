import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ShieldCheck, X } from 'lucide-react';
import type { PreparedAction } from '@shared/types';
import { t, type Lang } from '@renderer/lib/i18n';

interface ActionApprovalModalProps {
  lang: Lang;
  prepared: PreparedAction | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (prepared: PreparedAction) => void;
}

export const ActionApprovalModal: React.FC<ActionApprovalModalProps> = ({
  lang,
  prepared,
  busy = false,
  onCancel,
  onConfirm,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!prepared) return;
    const tick = () => {
      const rem = Math.max(0, Math.floor((new Date(prepared.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [prepared]);

  const isDanger = prepared?.action.kind === 'host.shutdown' || prepared?.action.kind === 'service.stop';

  return (
    <AnimatePresence>
      {prepared && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            className="glass-card relative w-full max-w-md overflow-hidden rounded-2xl p-5"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: isDanger ? 'var(--accent-coral)' : 'var(--border-accent)',
              boxShadow: 'var(--shadow-elevated)',
            }}
          >
            <div className="hero-border-beam" aria-hidden="true" />
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className="flex h-9 w-9 items-center justify-center rounded-xl"
                  style={{
                    background: isDanger ? 'rgba(251, 113, 133, 0.15)' : 'rgba(226, 164, 88, 0.15)',
                    color: isDanger ? 'var(--accent-coral)' : 'var(--accent-gold)',
                  }}
                >
                  {isDanger ? <AlertTriangle className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
                </div>
                <div>
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {lang === 'zh-CN' ? '二阶段敏感操作确认' : 'Two-Phase Action Approval'}
                  </h3>
                  <p className="font-mono-ui text-[11px] opacity-60">{prepared.action.kind}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg p-1 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="mt-4 rounded-xl border p-3.5 text-xs leading-relaxed"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
            >
              <div style={{ color: 'var(--text-primary)' }}>{prepared.summary}</div>
              <div className="mt-2.5 flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span className="font-mono-ui">Job: {prepared.jobId}</span>
                <span className="font-mono-ui">
                  {lang === 'zh-CN' ? `有效倒计时 ${secondsLeft}s` : `Expires in ${secondsLeft}s`}
                </span>
              </div>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="rounded-xl border px-4 py-2 text-xs font-medium transition-colors hover:bg-slate-400/10 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                disabled={busy || secondsLeft === 0}
                onClick={() => onConfirm(prepared)}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-white transition-opacity disabled:opacity-40 cursor-pointer"
                style={{ background: isDanger ? '#e11d48' : '#c9853b' }}
              >
                {busy
                  ? lang === 'zh-CN'
                    ? '提交中...'
                    : 'Committing...'
                  : t(lang, 'confirm')}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
