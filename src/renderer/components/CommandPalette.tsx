import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Archive,
  ArrowRight,
  Cpu,
  FileCode2,
  GitBranch,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  MessageSquare,
  Monitor,
  Moon,
  PlusCircle,
  RefreshCw,
  Search,
  Server,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { HostProfile } from '@shared/types';
import type { NavId } from './Sidebar';
import type { Lang } from '@renderer/lib/i18n';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  lang: Lang;
  theme: 'dark' | 'light';
  soundEnabled: boolean;
  profiles: HostProfile[];
  activeProfile: HostProfile | null;
  onNavigate: (nav: NavId) => void;
  onOpenPanel: (panelId: string) => void;
  onSwitchProfile: (id: string) => void;
  onReconnect: () => void;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  onToggleSound: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  lang,
  theme,
  soundEnabled,
  profiles,
  activeProfile,
  onNavigate,
  onOpenPanel,
  onSwitchProfile,
  onReconnect,
  onToggleTheme,
  onToggleLang,
  onToggleSound,
}) => {
  const zh = lang === 'zh-CN';
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelected(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];
    if (activeProfile) {
      const navs: { id: NavId; zh: string; en: string; icon: React.ComponentType<{ className?: string }> }[] = [
        { id: 'overview', zh: '总览仪表盘', en: 'Overview', icon: LayoutGrid },
        { id: 'services', zh: '服务与进程', en: 'Services & Diagnostics', icon: Server },
        { id: 'documents', zh: '文档与护栏', en: 'Documents & Guardrails', icon: FileCode2 },
        { id: 'memory', zh: '记忆与 Git', en: 'Memory & Git', icon: GitBranch },
        { id: 'model', zh: '模型与参数', en: 'Models & Config', icon: Cpu },
        { id: 'media', zh: '媒体资源库', en: 'Media Library', icon: ImageIcon },
        { id: 'messaging', zh: '消息桥接', en: 'Messaging Bridge', icon: MessageSquare },
        { id: 'shortcuts', zh: '趣味指令台', en: 'Action Deck & Fun Lab', icon: Sparkles },
        { id: 'logs', zh: '实时日志', en: 'Live Logs', icon: Terminal },
        { id: 'backups', zh: '备份与恢复', en: 'Backups', icon: Archive },
        { id: 'panels', zh: '自定义面板', en: 'Web Panels', icon: Monitor },
        { id: 'settings', zh: '配置与设置', en: 'Profile & Settings', icon: Settings },
        { id: 'wizard', zh: '新增远端主机', en: 'Add Remote Host', icon: PlusCircle },
      ];
      for (const n of navs) {
        list.push({
          id: `nav-${n.id}`,
          group: zh ? '页面跳转' : 'Navigation',
          label: zh ? n.zh : n.en,
          hint: n.id,
          icon: n.icon,
          run: () => onNavigate(n.id),
        });
      }
      for (const panel of activeProfile.panels) {
        list.push({
          id: `panel-${panel.id}`,
          group: zh ? '直达内嵌面板' : 'Open Web Panel',
          label: `${zh ? '打开面板：' : 'Open Panel: '}${panel.name}`,
          hint: panel.kind === 'ssh-forward' ? `:${panel.remotePort}` : panel.path,
          icon: Monitor,
          run: () => onOpenPanel(panel.id),
        });
      }
      list.push({
        id: 'act-reconnect',
        group: zh ? '快捷操作' : 'Quick Actions',
        label: zh ? '立即重连 SSH 隧道' : 'Reconnect SSH Tunnel',
        hint: activeProfile.name,
        icon: RefreshCw,
        run: onReconnect,
      });
    }

    for (const p of profiles) {
      if (p.id === activeProfile?.id) continue;
      list.push({
        id: `prof-${p.id}`,
        group: zh ? '切换主机' : 'Switch Host',
        label: p.name,
        hint: p.preset,
        icon: Server,
        run: () => onSwitchProfile(p.id),
      });
    }

    list.push(
      {
        id: 'act-theme',
        group: zh ? '外观与偏好' : 'Preferences',
        label:
          theme === 'dark'
            ? zh
              ? '切换为画廊浅色主题 (Editorial Ivory)'
              : 'Switch to Editorial Ivory Light Theme'
            : zh
            ? '切换为午夜墨蓝主题 (Midnight Ink)'
            : 'Switch to Midnight Ink Dark Theme',
        icon: theme === 'dark' ? Sun : Moon,
        run: onToggleTheme,
      },
      {
        id: 'act-lang',
        group: zh ? '外观与偏好' : 'Preferences',
        label: zh ? '切换界面语言为 English' : 'Switch Language to 简体中文',
        icon: Globe,
        run: onToggleLang,
      },
      {
        id: 'act-sound',
        group: zh ? '外观与偏好' : 'Preferences',
        label: soundEnabled
          ? zh
            ? '关闭界面微交互音效'
            : 'Mute Tactile UI Sounds'
          : zh
          ? '开启界面微交互音效'
          : 'Enable Tactile UI Sounds',
        icon: soundEnabled ? VolumeX : Volume2,
        run: onToggleSound,
      },
    );

    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.hint?.toLowerCase().includes(q) ?? false),
    );
  }, [activeProfile, profiles, query, zh, theme, soundEnabled, onNavigate, onOpenPanel, onReconnect, onSwitchProfile, onToggleTheme, onToggleLang, onToggleSound]);

  useEffect(() => {
    setSelected((s) => Math.min(s, Math.max(0, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelected((s) => (items.length ? (s + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelected((s) => (items.length ? (s - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[selected]) {
        e.preventDefault();
        items[selected].run();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, items, selected, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onMouseDown={onClose}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-20 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, y: -14, scale: 0.96, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -10, scale: 0.97, filter: 'blur(3px)' }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onMouseDown={(e) => e.stopPropagation()}
            className="relative w-full max-w-lg overflow-hidden rounded-2xl border"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-elevated)',
              backdropFilter: 'blur(26px)',
            }}
          >
            <div className="hero-border-beam" aria-hidden="true" />
            <div className="flex items-center gap-3 border-b px-4 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-gold)' }} />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={zh ? '快速跳转页面、切换主机或执行操作...' : 'Jump to view, switch host, or run action...'}
                className="w-full bg-transparent text-sm outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
              <kbd
                className="font-mono-ui rounded-md border px-1.5 py-0.5 text-[10px]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                ESC
              </kbd>
            </div>

            <div className="max-h-80 overflow-y-auto p-2">
              {items.map((item, idx) => {
                const Icon = item.icon;
                const active = idx === selected;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setSelected(idx)}
                    onClick={() => {
                      item.run();
                      onClose();
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-xs transition-colors cursor-pointer"
                    style={{
                      background: active ? 'rgba(232, 179, 102, 0.14)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate font-medium">{item.label}</span>
                      <span className="text-[10.5px] opacity-45">{item.group}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.hint && <span className="font-mono-ui text-[10.5px] opacity-45">{item.hint}</span>}
                      {active && <ArrowRight className="h-3.5 w-3.5" style={{ color: 'var(--accent-gold)' }} />}
                    </div>
                  </button>
                );
              })}
              {items.length === 0 && (
                <div className="py-8 text-center text-xs opacity-50">
                  {zh ? '未找到匹配指令' : 'No matching commands'}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
