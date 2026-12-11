import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Archive,
  BookOpen,
  Cpu,
  FileCode2,
  GitBranch,
  Image as ImageIcon,
  LayoutGrid,
  MessageSquare,
  Monitor,
  PlusCircle,
  Server,
  Settings,
  Sparkles,
  Terminal,
} from 'lucide-react';
import clsx from 'clsx';
import type { Capabilities, CapabilityKey, ConnectionState, HostProfile, ProfileModules } from '@shared/types';
import { t, type I18nKey, type Lang } from '@renderer/lib/i18n';
import { playUiSound } from '@renderer/lib/sound';

export type NavId =
  | 'overview'
  | 'services'
  | 'documents'
  | 'memory'
  | 'model'
  | 'media'
  | 'messaging'
  | 'shortcuts'
  | 'logs'
  | 'backups'
  | 'panels'
  | 'settings'
  | 'wizard';

interface NavSpec {
  id: NavId;
  labelKey: I18nKey;
  icon: React.ComponentType<{ className?: string }>;
  moduleKey?: keyof ProfileModules;
  capKey?: CapabilityKey;
}

const CORE_NAV: NavSpec[] = [
  { id: 'overview', labelKey: 'navOverview', icon: LayoutGrid },
  { id: 'services', labelKey: 'navServices', icon: Server, moduleKey: 'services', capKey: 'services' },
  { id: 'documents', labelKey: 'navDocuments', icon: FileCode2, moduleKey: 'documents', capKey: 'documents' },
  { id: 'memory', labelKey: 'navMemory', icon: GitBranch, moduleKey: 'memory', capKey: 'memory' },
  { id: 'model', labelKey: 'navModel', icon: Cpu, moduleKey: 'model', capKey: 'model' },
  { id: 'media', labelKey: 'navMedia', icon: ImageIcon, moduleKey: 'media', capKey: 'media' },
  { id: 'messaging', labelKey: 'navMessaging', icon: MessageSquare, moduleKey: 'messaging', capKey: 'messaging' },
  { id: 'shortcuts', labelKey: 'navShortcuts', icon: Sparkles, moduleKey: 'shortcuts' },
  { id: 'logs', labelKey: 'navLogs', icon: Terminal, moduleKey: 'logs', capKey: 'logs' },
  { id: 'backups', labelKey: 'navBackups', icon: Archive, moduleKey: 'backups', capKey: 'backups' },
  { id: 'panels', labelKey: 'navPanels', icon: Monitor, moduleKey: 'panels' },
];

interface SidebarProps {
  lang: Lang;
  activeNav: NavId;
  onSelect: (id: NavId) => void;
  profile: HostProfile;
  capabilities: Capabilities | null;
  connection: ConnectionState | null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  lang,
  activeNav,
  onSelect,
  profile,
  capabilities,
  connection,
}) => {
  const [hovered, setHovered] = useState<NavId | null>(null);

  const visibleItems = CORE_NAV.filter((spec) => {
    if (!spec.moduleKey) return true;
    if (spec.id === 'shortcuts') return profile.modules.shortcuts !== false;
    if (!profile.modules[spec.moduleKey]) return false;
    if (spec.id === 'panels') return true;
    if (!profile.ops.enabled) return false;
    if (!capabilities || !spec.capKey) return true;
    const cap = capabilities.modules[spec.capKey];
    if (!cap) return false;
    // Show temporarily_unavailable items with degraded badge so users see why; hide disabled/not_configured/unsupported cleanly
    return cap.available || cap.reasonCode === 'temporarily_unavailable';
  });

  const connPhase = connection?.phase ?? 'disconnected';

  return (
    <aside className="glass-rail flex w-[238px] shrink-0 flex-col justify-between p-3.5 select-none">
      <div className="flex min-h-0 flex-1 flex-col gap-3.5">
        {/* Active Host Identity Card with Breathing Halo */}
        <motion.div
          whileHover={{ y: -1, scale: 1.01 }}
          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
          onClick={() => onSelect('overview')}
          className="flex cursor-pointer items-center gap-3 rounded-2xl border p-2.5 transition-colors"
          style={{
            borderColor: 'var(--border-subtle)',
            background: 'var(--bg-card)',
          }}
        >
          <div
            className={clsx(
              'relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white',
              connPhase === 'connected'
                ? 'status-halo-online'
                : connPhase === 'degraded'
                ? 'status-halo-degraded'
                : '',
            )}
            style={{ background: profile.accentColor }}
          >
            {profile.avatarLabel}
            <span
              className={clsx(
                'absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2',
                connPhase === 'connected'
                  ? 'bg-emerald-400'
                  : connPhase === 'degraded'
                  ? 'bg-amber-400'
                  : 'bg-slate-400',
              )}
              style={{ borderColor: 'var(--bg-deep)' }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {profile.name}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span className="font-mono-ui truncate">{profile.preset}</span>
            </div>
          </div>
        </motion.div>

        {/* Capability-Driven Spring Navigation Rail */}
        <nav
          className="relative flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5"
          onMouseLeave={() => setHovered(null)}
        >
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeNav === item.id;
            const isHovered = hovered === item.id;
            const degradedCap =
              item.capKey &&
              capabilities?.modules[item.capKey] &&
              !capabilities.modules[item.capKey].available;

            return (
              <motion.button
                key={item.id}
                type="button"
                onClick={() => {
                  playUiSound('tick');
                  onSelect(item.id);
                }}
                onMouseEnter={() => setHovered(item.id)}
                whileTap={{ scale: 0.975 }}
                className="group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium outline-none cursor-pointer"
                style={{
                  color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                {isHovered && !isActive && (
                  <motion.div
                    layoutId="canto-nav-hover"
                    transition={{ type: 'spring', stiffness: 500, damping: 36, mass: 0.6 }}
                    className="pointer-events-none absolute inset-0 rounded-xl"
                    style={{ background: 'rgba(133, 160, 204, 0.1)' }}
                  />
                )}

                {isActive && (
                  <motion.div
                    layoutId="canto-nav-active"
                    transition={{ type: 'spring', stiffness: 420, damping: 30, mass: 0.78 }}
                    className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl border"
                    style={{
                      background:
                        'linear-gradient(105deg, rgba(127, 162, 219, 0.22) 0%, rgba(86, 204, 242, 0.11) 48%, rgba(232, 179, 102, 0.2) 100%)',
                      borderColor: 'var(--border-accent)',
                      boxShadow: 'var(--shadow-pill)',
                    }}
                  >
                    <span
                      key={`sheen-${item.id}`}
                      className="nav-pill-sheen pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                    />
                  </motion.div>
                )}

                {isActive && (
                  <motion.span
                    layoutId="canto-nav-bar"
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                    className="pointer-events-none absolute left-1 top-2 bottom-2 w-[3px] rounded-full bg-gradient-to-b from-sky-400 via-[#85a0cc] to-[#e8b366] shadow-[0_0_12px_rgba(232,179,102,0.85)]"
                  />
                )}

                <motion.span
                  animate={{
                    scale: isActive ? 1.14 : isHovered ? 1.07 : 1,
                    rotate: isActive ? [0, -8, 4, 0] : 0,
                  }}
                  transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-10 flex h-5 w-5 items-center justify-center"
                  style={{ color: isActive ? 'var(--accent-gold)' : undefined }}
                >
                  <Icon className="h-[16px] w-[16px]" />
                </motion.span>

                <span className="relative z-10 flex-1 truncate">{t(lang, item.labelKey)}</span>

                {degradedCap && (
                  <span
                    title={capabilities?.modules[item.capKey!]?.message || 'Temporarily unavailable'}
                    className="relative z-10 h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_8px_#f59e0b]"
                  />
                )}

                {isActive && !degradedCap && (
                  <motion.span
                    layoutId="canto-nav-dot"
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                    className="relative z-10 h-1.5 w-1.5 rounded-full shadow-[0_0_10px_#e8b366]"
                    style={{ background: 'var(--accent-gold)' }}
                  />
                )}
              </motion.button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Footer Actions: Profile Settings + Setup Wizard */}
      <div className="mt-3 flex flex-col gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
        <button
          type="button"
          onClick={() => onSelect('settings')}
          className={clsx(
            'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
            activeNav === 'settings' ? 'bg-amber-400/15' : 'hover:bg-slate-400/10',
          )}
          style={{ color: activeNav === 'settings' ? 'var(--accent-gold)' : 'var(--text-secondary)' }}
        >
          <Settings className="h-4 w-4" />
          <span>{t(lang, 'navSettings')}</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('wizard')}
          className={clsx(
            'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
            activeNav === 'wizard' ? 'bg-amber-400/15' : 'hover:bg-slate-400/10',
          )}
          style={{ color: activeNav === 'wizard' ? 'var(--accent-gold)' : 'var(--text-secondary)' }}
        >
          <PlusCircle className="h-4 w-4" />
          <span>{t(lang, 'navWizard')}</span>
        </button>

        <div className="mt-1 flex items-center gap-2 px-3 text-[10px] opacity-45">
          <BookOpen className="h-3 w-3" />
          <span>Canto OSS · MIT License</span>
        </div>
      </div>
    </aside>
  );
};
