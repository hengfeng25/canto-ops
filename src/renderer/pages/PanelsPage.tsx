import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  Loader2,
  Monitor,
  PauseCircle,
  RefreshCw,
  Settings,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { HostProfile, PanelStatus, RemotePanel } from '@shared/types';
import { getApi, isElectronHost } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import { StatusPill } from '@renderer/components/UiPrimitives';
import { playUiSound } from '@renderer/lib/sound';
import type { Lang } from '@renderer/lib/i18n';

interface PanelsPageProps {
  lang: Lang;
  profile: HostProfile;
  initialPanelId?: string | null;
  onOpenSettings: () => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const PanelsPage: React.FC<PanelsPageProps> = ({
  lang,
  profile,
  initialPanelId,
  onOpenSettings,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const panels: RemotePanel[] = profile.panels;
  const [activePanelId, setActivePanelId] = useState<string | null>(
    initialPanelId && panels.some((p) => p.id === initialPanelId) ? initialPanelId : panels[0]?.id ?? null,
  );
  const [panelStatus, setPanelStatus] = useState<PanelStatus | null>(null);
  const [externalOpenedIds, setExternalOpenedIds] = useState<Record<string, boolean>>({});
  const hostBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialPanelId && panels.some((p) => p.id === initialPanelId)) {
      setActivePanelId(initialPanelId);
    } else if (!activePanelId || !panels.some((p) => p.id === activePanelId)) {
      setActivePanelId(panels[0]?.id ?? null);
    }
  }, [profile.id, initialPanelId, panels]);

  const activePanel = panels.find((p) => p.id === activePanelId) ?? null;

  // Compute a stable config fingerprint so editing a panel's port/path cleanly reloads it
  const panelConfigKey = useMemo(() => {
    if (!activePanel) return '';
    return activePanel.kind === 'ssh-forward'
      ? `${activePanel.id}:${activePanel.remoteHost}:${activePanel.remotePort}:${activePanel.path}:${activePanel.embeddable}`
      : `${activePanel.id}:${activePanel.directUrl}:${activePanel.path}:${activePanel.embeddable}`;
  }, [activePanel]);

  useEffect(() => {
    if (!isElectronHost()) return;
    return getApi().panels.onStatus((status) => {
      if (status.profileId === profile.id) {
        setPanelStatus(status);
      }
    });
  }, [profile.id]);

  useEffect(() => {
    if (!isElectronHost() || !activePanel || !activePanel.embeddable) {
      setPanelStatus(null);
      getApi().panels.hide().catch(() => {});
      return;
    }

    let cancelled = false;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    setPanelStatus({
      profileId: profile.id,
      panelId: activePanel.id,
      attemptId: 'init',
      state: 'opening',
    });

    const syncBounds = () => {
      if (cancelled) return;
      const el = hostBoxRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 80) return;
      getApi()
        .panels.show(profile.id, activePanel.id, {
          x: Math.max(0, Math.round(rect.left)),
          y: Math.max(0, Math.round(rect.top)),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        })
        .catch((err) => {
          if (!cancelled) {
            setPanelStatus((prev) =>
              prev?.panelId === activePanel.id && (prev.state === 'error' || prev.state === 'blocked')
                ? prev
                : {
                    profileId: profile.id,
                    panelId: activePanel.id,
                    attemptId: 'err',
                    state: 'error',
                    message: err instanceof Error ? err.message : String(err),
                  },
            );
          }
        });
    };

    const debouncedSync = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(syncBounds, 55);
    };

    // Wait for page entrance animation (~320ms) to settle so initial bounds are exact
    const bootTimer = setTimeout(syncBounds, 320);
    const ro = new ResizeObserver(debouncedSync);
    if (hostBoxRef.current) ro.observe(hostBoxRef.current);
    window.addEventListener('resize', debouncedSync);

    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      if (resizeTimer) clearTimeout(resizeTimer);
      ro.disconnect();
      window.removeEventListener('resize', debouncedSync);
      getApi().panels.hide().catch(() => {});
    };
  }, [profile.id, panelConfigKey]);

  const activeStatus = panelStatus && activePanel && panelStatus.panelId === activePanel.id ? panelStatus : null;

  const handleReload = async () => {
    if (!activePanel) return;
    playUiSound('tick');
    try {
      await getApi().panels.reload(profile.id, activePanel.id);
    } catch (err) {
      onToast('error', zh ? '刷新面板失败' : 'Reload failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenExternal = async () => {
    if (!activePanel) return;
    playUiSound('tick');
    try {
      await getApi().panels.openExternal(profile.id, activePanel.id);
      if (activePanel.kind === 'ssh-forward') {
        setExternalOpenedIds((prev) => ({ ...prev, [activePanel.id]: true }));
      }
      onToast('info', zh ? '已在系统浏览器打开' : 'Opened in external browser', activePanel.name);
    } catch (err) {
      onToast('error', zh ? '外部打开失败' : 'Failed to open external panel', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCloseExternal = async () => {
    if (!activePanel) return;
    playUiSound('tick');
    await getApi().panels.closeExternal(profile.id, activePanel.id).catch(() => {});
    setExternalOpenedIds((prev) => ({ ...prev, [activePanel.id]: false }));
    onToast('info', zh ? '已关闭外部转发隧道' : 'Closed external tunnel', activePanel.name);
  };

  const handleCopyAuthHint = () => {
    if (!activePanel?.authHint) return;
    playUiSound('tick');
    void navigator.clipboard?.writeText(activePanel.authHint);
    onToast('success', zh ? '已复制认证提示' : 'Copied auth hint');
  };

  const stateBadge = activeStatus?.state ?? 'idle';

  return (
    <div className="flex h-full flex-col gap-3 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {panels.map((p) => {
            const active = p.id === activePanelId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  playUiSound('tick');
                  setActivePanelId(p.id);
                }}
                className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer"
                style={{
                  borderColor: active ? 'var(--border-accent)' : 'var(--border-subtle)',
                  background: active ? 'rgba(232, 179, 102, 0.14)' : 'var(--bg-card)',
                  color: active ? 'var(--accent-gold)' : 'var(--text-secondary)',
                }}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>{p.name}</span>
                {p.kind === 'ssh-forward' && (
                  <span className="font-mono-ui text-[10px] opacity-60">:{p.remotePort}</span>
                )}
              </button>
            );
          })}
          {activePanel && isElectronHost() && activePanel.embeddable && (
            <StatusPill
              state={
                stateBadge === 'ready'
                  ? 'connected'
                  : stateBadge === 'opening' || stateBadge === 'suspended'
                  ? 'connecting'
                  : 'error'
              }
              label={
                stateBadge === 'ready'
                  ? zh
                    ? '内嵌已就绪'
                    : 'live'
                  : stateBadge === 'opening'
                  ? zh
                    ? '建立隧道中'
                    : 'opening'
                  : stateBadge === 'suspended'
                  ? zh
                    ? '已暂挂'
                    : 'suspended'
                  : stateBadge === 'blocked'
                  ? zh
                    ? '跨域拦截'
                    : 'blocked'
                  : zh
                  ? '加载失败'
                  : 'error'
              }
            />
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {activePanel && (
            <>
              {activePanel.authHint && (
                <button
                  type="button"
                  onClick={handleCopyAuthHint}
                  className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" style={{ color: 'var(--accent-gold)' }} />
                  <span>{zh ? '复制提示' : 'Copy Hint'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleReload}
                className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{zh ? '刷新画面' : 'Reload'}</span>
              </button>
              <button
                type="button"
                onClick={handleOpenExternal}
                className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{zh ? '浏览器外开' : 'Open External'}</span>
              </button>
              {externalOpenedIds[activePanel.id] && (
                <button
                  type="button"
                  onClick={handleCloseExternal}
                  className="btn-canto-ghost flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-rose-400 cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>{zh ? '关闭外开隧道' : 'Close Tunnel'}</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
            style={{ color: 'var(--accent-gold)' }}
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
          {(!isElectronHost() || !activePanel.embeddable) ? (
            <div className="max-w-md space-y-3 p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              <Monitor className="mx-auto h-10 w-10 opacity-45" style={{ color: 'var(--accent-gold)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {activePanel.name}
              </div>
              <div
                className="font-mono-ui rounded-lg border px-3 py-1.5 text-[11px]"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
              >
                {activePanel.kind === 'ssh-forward'
                  ? `ssh-forward → ${activePanel.remoteHost}:${activePanel.remotePort}${activePanel.path}`
                  : activePanel.directUrl}
              </div>
              <p className="leading-relaxed opacity-75">
                {!activePanel.embeddable
                  ? zh
                    ? '该面板已设为仅外部浏览器打开，请点击右上角「浏览器外开」。'
                    : 'This panel is configured for external browser launch only.'
                  : zh
                  ? '在 Electron 桌面端运行时，此区域将自动挂载沙盒化远程面板。'
                  : 'Sandboxed remote panels embed here automatically when running inside the Electron desktop app.'}
              </p>
            </div>
          ) : stateBadge === 'opening' ? (
            <div className="max-w-md space-y-3 p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              <Loader2 className="mx-auto h-8 w-8 animate-spin" style={{ color: 'var(--accent-gold)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {zh ? `正在连接 ${activePanel.name}...` : `Opening ${activePanel.name}...`}
              </div>
              <div
                className="font-mono-ui rounded-lg border px-3 py-1.5 text-[11px]"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
              >
                {activePanel.kind === 'ssh-forward'
                  ? `127.0.0.1:${activePanel.remotePort}${activePanel.path} (direct loopback)`
                  : activePanel.directUrl}
              </div>
              <p className="opacity-70">
                {zh
                  ? '正在建立独立 SSH 动态转发并绕过系统代理，完成后自动呈现画面。'
                  : 'Establishing isolated SSH loopback forward with direct proxy bypass...'}
              </p>
            </div>
          ) : stateBadge === 'suspended' ? (
            <div className="max-w-md space-y-2 p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              <PauseCircle className="mx-auto h-8 w-8 opacity-55" style={{ color: 'var(--accent-periwinkle)' }} />
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {zh ? '面板已临时暂挂（隧道保持在线）' : 'Panel temporarily suspended (tunnel kept alive)'}
              </div>
              <p className="opacity-70">
                {zh ? '关闭指令栏或确认弹窗后将无缝恢复原画面。' : 'Closes overlay to seamlessly restore the live view.'}
              </p>
            </div>
          ) : stateBadge === 'blocked' ? (
            <div className="max-w-md space-y-3 p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              <ShieldAlert className="mx-auto h-9 w-9 text-amber-400" />
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {zh ? '检测到跨源跳转，已按安全策略拦截' : 'Cross-origin navigation blocked by sandbox'}
              </div>
              {activeStatus?.blockedUrl && (
                <div
                  className="font-mono-ui break-all rounded-lg border px-3 py-1.5 text-[11px]"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
                >
                  {activeStatus.blockedUrl}
                </div>
              )}
              <div className="flex justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleReload}
                  className="btn-canto-secondary rounded-xl px-3.5 py-2 text-xs cursor-pointer"
                >
                  {zh ? '返回原始地址' : 'Reload Origin'}
                </button>
                <button
                  type="button"
                  onClick={handleOpenExternal}
                  className="btn-canto-primary rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
                >
                  {zh ? '在外部浏览器打开' : 'Open External'}
                </button>
              </div>
            </div>
          ) : stateBadge === 'error' ? (
            <div className="max-w-md space-y-3 p-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              <AlertTriangle className="mx-auto h-9 w-9 text-rose-400" />
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {zh ? `无法加载 ${activePanel.name}` : `Could not load ${activePanel.name}`}
              </div>
              <p className="leading-relaxed text-rose-300/90">
                {activeStatus?.message || (zh ? '请检查远端服务端口与 SSH 隧道状态。' : 'Check remote service port and SSH tunnel status.')}
              </p>
              <div className="flex justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleReload}
                  className="btn-canto-primary rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
                >
                  {zh ? '重新加载' : 'Retry'}
                </button>
                <button
                  type="button"
                  onClick={handleOpenExternal}
                  className="btn-canto-secondary rounded-xl px-3.5 py-2 text-xs cursor-pointer"
                >
                  {zh ? '浏览器外开' : 'Open External'}
                </button>
              </div>
            </div>
          ) : (
            <div className="text-xs opacity-40">{activePanel.name}</div>
          )}
        </div>
      ) : (
        <GlassCard title={zh ? '尚未配置任何自定义面板' : 'No Web Panels Configured'}>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {zh
              ? '你可以在“配置与设置”页为当前主机添加任意 SSH 转发端口（如 Grafana 3000、noVNC 6081、Agent Console 18082）或直接 HTTPS 地址。'
              : 'Add any SSH-forwarded localhost port (Grafana, noVNC, Agent Console) or HTTPS dashboard in Profile Settings.'}
          </p>
        </GlassCard>
      )}
    </div>
  );
};
