import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Monitor, RefreshCw, Settings } from 'lucide-react';
import type { HostProfile, RemotePanel } from '@shared/types';
import { getApi, isElectronHost } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface PanelsPageProps {
  lang: Lang;
  profile: HostProfile;
  onOpenSettings: () => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const PanelsPage: React.FC<PanelsPageProps> = ({
  lang,
  profile,
  onOpenSettings,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const panels: RemotePanel[] = profile.panels;
  const [activePanelId, setActivePanelId] = useState<string | null>(panels[0]?.id ?? null);
  const hostBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setActivePanelId(panels[0]?.id ?? null);
  }, [profile.id, panels.length]);

  const activePanel = panels.find((p) => p.id === activePanelId) ?? null;

  useEffect(() => {
    if (!isElectronHost() || !activePanel || !activePanel.embeddable) {
      getApi().panels.hide().catch(() => {});
      return;
    }

    const syncBounds = () => {
      const el = hostBoxRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 50 || rect.height < 50) return;
      getApi()
        .panels.show(profile.id, activePanel.id, {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        })
        .catch(() => {});
    };

    const raf = requestAnimationFrame(syncBounds);
    const ro = new ResizeObserver(syncBounds);
    if (hostBoxRef.current) ro.observe(hostBoxRef.current);
    window.addEventListener('resize', syncBounds);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', syncBounds);
      getApi().panels.hide().catch(() => {});
    };
  }, [profile.id, activePanel?.id, activePanel?.embeddable]);

  const handleOpenExternal = async () => {
    if (!activePanel) return;
    try {
      await getApi().panels.openExternal(profile.id, activePanel.id);
    } catch (err) {
      onToast('error', zh ? '外部打开失败' : 'Failed to open external panel', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {panels.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setActivePanelId(p.id)}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer"
              style={{
                borderColor: p.id === activePanelId ? 'var(--border-accent)' : 'var(--border-subtle)',
                background: p.id === activePanelId ? 'rgba(226, 164, 88, 0.14)' : 'var(--bg-card)',
                color: p.id === activePanelId ? 'var(--accent-gold)' : 'var(--text-secondary)',
              }}
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>{p.name}</span>
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          {activePanel && (
            <>
              <button
                type="button"
                onClick={() => void getApi().panels.reload(profile.id, activePanel.id)}
                className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{zh ? '刷新画面' : 'Reload'}</span>
              </button>
              <button
                type="button"
                onClick={handleOpenExternal}
                className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{zh ? '在浏览器中打开' : 'Open External'}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-gold)' }}
          >
            <Settings className="h-3.5 w-3.5" />
            <span>{zh ? '管理面板' : 'Edit Panels'}</span>
          </button>
        </div>
      </div>

      {activePanel ? (
        <div
          ref={hostBoxRef}
          className="glass-card relative flex min-h-[460px] flex-1 items-center justify-center overflow-hidden rounded-2xl"
        >
          {(!isElectronHost() || !activePanel.embeddable) && (
            <div className="max-w-md space-y-3 p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              <Monitor className="mx-auto h-10 w-10 opacity-45" style={{ color: 'var(--accent-gold)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {activePanel.name}
              </div>
              <div className="font-mono-ui rounded-lg border px-3 py-1.5 text-[11px]" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
                {activePanel.kind === 'ssh-forward'
                  ? `ssh-forward → ${activePanel.remoteHost}:${activePanel.remotePort}${activePanel.path}`
                  : activePanel.directUrl}
              </div>
              <p className="leading-relaxed opacity-75">
                {!activePanel.embeddable
                  ? zh
                    ? '该面板已设为仅外部浏览器打开，请点击右上角按钮。'
                    : 'This panel is configured for external browser launch only.'
                  : zh
                  ? '在 Electron 桌面端运行时，此区域将自动挂载沙盒化远程面板。'
                  : 'Sandboxed remote panels embed here automatically when running inside the Electron desktop app.'}
              </p>
            </div>
          )}
        </div>
      ) : (
        <GlassCard title={zh ? '尚未配置任何自定义面板' : 'No Web Panels Configured'}>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {zh
              ? '你可以在“配置与设置”页为当前主机添加任意 SSH 转发端口（如 Grafana 3000、noVNC 6080、Agent Console 18082）或直接 HTTPS 地址。'
              : 'Add any SSH-forwarded localhost port (Grafana, noVNC, Agent Console) or HTTPS dashboard in Profile Settings.'}
          </p>
        </GlassCard>
      )}
    </div>
  );
};
