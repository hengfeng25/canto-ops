import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  Copy,
  Globe,
  Minus,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Square,
  Sun,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { ConnectionState, HostProfile } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { t, type Lang } from '@renderer/lib/i18n';
import cantoLogo from '@renderer/assets/canto-logo.png';

interface TitleBarProps {
  theme: 'dark' | 'light';
  lang: Lang;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  profiles: HostProfile[];
  activeProfile: HostProfile | null;
  connection: ConnectionState | null;
  onSwitchProfile: (id: string) => void;
  onOpenWizard: () => void;
  onOpenCommand: () => void;
  onClickConnection: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  theme,
  lang,
  onToggleTheme,
  onToggleLang,
  profiles,
  activeProfile,
  connection,
  onSwitchProfile,
  onOpenWizard,
  onOpenCommand,
  onClickConnection,
}) => {
  const [maximized, setMaximized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const api = getApi();
    api.window.isMaximized().then(setMaximized).catch(() => {});
    return api.window.onMaximizeChange(setMaximized);
  }, []);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, []);

  const isPanelOnly = Boolean(activeProfile && !activeProfile.ops.enabled);
  const phase = connection?.phase ?? 'disconnected';
  const isConnected = phase === 'connected';
  const isDegraded = phase === 'degraded';
  const isBusy = phase === 'connecting';

  const linkText = !activeProfile
    ? lang === 'zh-CN'
      ? '尚未配置主机'
      : 'No host selected'
    : isPanelOnly
    ? t(lang, 'panelOnly')
    : isConnected
    ? `${connection?.route?.path === 'derp' ? 'DERP' : 'SSH'}${
        connection?.route?.latencyMs != null ? ` · ${connection.route.latencyMs}ms` : ''
      }`
    : isDegraded
    ? `${t(lang, 'degraded')}${connection?.route?.latencyMs != null ? ` · ${connection.route.latencyMs}ms` : ''}`
    : isBusy
    ? t(lang, 'connecting')
    : t(lang, 'disconnected');

  return (
    <header
      className="drag-region relative z-40 flex h-12 shrink-0 items-center justify-between border-b px-4 select-none"
      style={{
        borderColor: 'var(--border-subtle)',
        background: 'var(--bg-rail)',
        backdropFilter: 'blur(20px)',
      }}
    >
      {/* Left: Canto Brand + Multi-Profile Switcher */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2.5">
          <img
            src={cantoLogo}
            alt="Canto"
            className="h-7 w-7 rounded-lg object-cover drop-shadow-[0_2px_8px_rgba(226,164,88,0.28)]"
          />
          <div className="flex items-baseline gap-2">
            <span className="font-serif-brand text-[17px] tracking-wide" style={{ color: 'var(--text-primary)' }}>
              Canto
            </span>
            <span className="text-[10px] font-medium tracking-[0.18em] uppercase opacity-45">
              Ops
            </span>
          </div>
        </div>

        {profiles.length > 0 && (
          <div ref={menuRef} className="no-drag relative ml-1">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              className="flex items-center gap-2 rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors hover:border-[var(--border-accent)] cursor-pointer"
              style={{
                borderColor: 'var(--border-subtle)',
                background: 'var(--bg-input)',
                color: 'var(--text-primary)',
              }}
            >
              <span
                className="flex h-4 w-4 items-center justify-center rounded-md text-[10px] font-bold text-white"
                style={{ background: activeProfile?.accentColor || '#E2A458' }}
              >
                {activeProfile?.avatarLabel?.slice(0, 2) || 'H'}
              </span>
              <span className="max-w-[150px] truncate">
                {activeProfile?.name || t(lang, 'switchProfile')}
              </span>
              <ChevronDown className="h-3.5 w-3.5 opacity-60" />
            </button>

            <AnimatePresence>
              {menuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.16 }}
                  className="glass-card absolute left-0 top-10 z-50 w-72 rounded-2xl p-2"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <div className="px-2.5 py-1 text-[10px] font-semibold tracking-widest uppercase opacity-50">
                    {t(lang, 'switchProfile')}
                  </div>
                  <div className="mt-1 flex max-h-64 flex-col gap-1 overflow-y-auto">
                    {profiles.map((p) => {
                      const active = p.id === activeProfile?.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onSwitchProfile(p.id);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-slate-400/10 cursor-pointer"
                          style={{
                            background: active ? 'rgba(226, 164, 88, 0.14)' : undefined,
                          }}
                        >
                          <span
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white"
                            style={{ background: p.accentColor }}
                          >
                            {p.avatarLabel}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {p.name}
                              </span>
                            </div>
                            <div className="truncate text-[11px] opacity-60">{p.preset}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenWizard();
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors hover:bg-amber-400/15 cursor-pointer"
                      style={{ color: 'var(--accent-gold)' }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t(lang, 'addHost')}
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Right: Command Trigger + Connection Pill + Lang + Theme + Window Controls */}
      <div className="no-drag flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenCommand}
          className="btn-canto-secondary hidden items-center gap-2 rounded-xl px-2.5 py-1 text-[11px] sm:flex cursor-pointer"
        >
          <Search className="h-3 w-3 opacity-60" />
          <span className="opacity-70">{lang === 'zh-CN' ? '快速指令' : 'Command'}</span>
          <kbd
            className="font-mono-ui rounded border px-1 text-[9.5px] opacity-60"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Ctrl K
          </kbd>
        </button>

        {activeProfile && (
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            onClick={onClickConnection}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium cursor-pointer"
            style={{
              borderColor: isConnected
                ? 'rgba(52, 211, 153, 0.35)'
                : isDegraded || isPanelOnly
                ? 'rgba(245, 158, 11, 0.38)'
                : isBusy
                ? 'rgba(133, 160, 204, 0.4)'
                : 'rgba(251, 113, 133, 0.35)',
              background: isConnected
                ? 'rgba(16, 185, 129, 0.11)'
                : isDegraded || isPanelOnly
                ? 'rgba(245, 158, 11, 0.11)'
                : isBusy
                ? 'rgba(133, 160, 204, 0.12)'
                : 'rgba(244, 63, 94, 0.11)',
              color: isConnected
                ? 'var(--accent-emerald)'
                : isDegraded || isPanelOnly
                ? 'var(--accent-amber)'
                : isBusy
                ? 'var(--accent-periwinkle)'
                : 'var(--accent-coral)',
            }}
          >
            {isConnected ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : isBusy ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            <span className="font-mono-ui">{linkText}</span>
          </motion.button>
        )}

        <button
          type="button"
          onClick={onToggleLang}
          title={lang === 'zh-CN' ? 'Switch to English' : '切换为简体中文'}
          className="flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition-colors hover:border-[var(--border-accent)] cursor-pointer"
          style={{
            borderColor: 'var(--border-subtle)',
            background: 'var(--bg-input)',
            color: 'var(--text-secondary)',
          }}
        >
          <Globe className="h-3 w-3" />
          <span>{lang === 'zh-CN' ? '中' : 'EN'}</span>
        </button>

        <motion.button
          whileTap={{ scale: 0.92 }}
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Gallery Light Theme' : 'Midnight Ink Dark Theme'}
          className="relative flex h-7 w-13 items-center rounded-full border p-0.5 cursor-pointer"
          style={{
            borderColor: 'var(--border-strong)',
            background: 'var(--bg-input)',
          }}
        >
          <motion.div
            layout
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            className={`flex h-5.5 w-5.5 items-center justify-center rounded-full ${
              theme === 'dark'
                ? 'ml-auto bg-amber-400/20 text-amber-300'
                : 'mr-auto bg-amber-500 text-white'
            }`}
          >
            {theme === 'dark' ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
          </motion.div>
        </motion.button>

        <div className="mx-0.5 h-4 w-px opacity-20" style={{ background: 'var(--text-secondary)' }} />

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => getApi().window.minimize()}
            className="flex h-7 w-8 items-center justify-center rounded-lg transition-colors hover:bg-slate-500/15 cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => getApi().window.toggleMaximize()}
            className="flex h-7 w-8 items-center justify-center rounded-lg transition-colors hover:bg-slate-500/15 cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            {maximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={() => getApi().window.close()}
            className="flex h-7 w-8 items-center justify-center rounded-lg transition-colors hover:bg-rose-500/80 hover:text-white cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
