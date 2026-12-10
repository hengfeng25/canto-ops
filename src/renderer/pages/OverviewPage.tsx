import React from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  RefreshCw,
  Server,
  Shield,
  Wifi,
} from 'lucide-react';
import type {
  Capabilities,
  CapabilityKey,
  ConnectionState,
  HostProfile,
  HostStatus,
} from '@shared/types';
import { GlassCard } from '@renderer/components/GlassCard';
import { RingGauge } from '@renderer/components/RingGauge';
import type { NavId } from '@renderer/components/Sidebar';
import type { Lang } from '@renderer/lib/i18n';

interface OverviewPageProps {
  lang: Lang;
  profile: HostProfile;
  connection: ConnectionState | null;
  status: HostStatus | null;
  capabilities: Capabilities | null;
  onRefresh: () => void;
  onReconnect: () => void;
  onNavigate: (nav: NavId) => void;
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}

function fmtUptime(sec: number, zh: boolean): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (zh) return `${d > 0 ? `${d}天 ` : ''}${h}小时 ${m}分`;
  return `${d > 0 ? `${d}d ` : ''}${h}h ${m}m`;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  lang,
  profile,
  connection,
  status,
  capabilities,
  onRefresh,
  onReconnect,
  onNavigate,
}) => {
  const zh = lang === 'zh-CN';
  const res = status?.resources;
  const memPct = res && res.memoryTotalBytes > 0 ? (res.memoryUsedBytes / res.memoryTotalBytes) * 100 : 0;
  const diskPct = res && res.diskTotalBytes > 0 ? (res.diskUsedBytes / res.diskTotalBytes) * 100 : 0;
  const cpuPct = res?.cpuPercent ?? 0;

  return (
    <div className="space-y-4 pb-8">
      {/* Top Row: Host Resource Telemetry & Connection Health */}
      <div className="grid gap-4 lg:grid-cols-3">
        <GlassCard
          className="lg:col-span-2"
          title={status?.hostname || profile.name}
          subtitle={
            status
              ? `${zh ? '在线时长' : 'Uptime'}: ${fmtUptime(status.uptimeSeconds, zh)} · ${profile.preset}`
              : profile.ops.enabled
              ? zh
                ? '正在等待宿主机状态上报...'
                : 'Waiting for host telemetry...'
              : zh
              ? '仅面板模式（未启用宿主机守护进程）'
              : 'Panel-Only Mode (Host daemon disabled)'
          }
          rightSlot={
            <button
              type="button"
              onClick={onRefresh}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-secondary)' }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{zh ? '刷新' : 'Refresh'}</span>
            </button>
          }
        >
          {profile.ops.enabled && res ? (
            <div className="grid grid-cols-3 gap-4 py-2">
              <RingGauge
                percent={cpuPct}
                label="CPU"
                valueText={`${cpuPct.toFixed(0)}%`}
                tone={cpuPct > 85 ? 'coral' : 'periwinkle'}
              />
              <RingGauge
                percent={memPct}
                label={zh ? '内存' : 'Memory'}
                valueText={`${memPct.toFixed(0)}%`}
                subText={`${fmtBytes(res.memoryUsedBytes)} / ${fmtBytes(res.memoryTotalBytes)}`}
                tone={memPct > 85 ? 'coral' : 'gold'}
              />
              <RingGauge
                percent={diskPct}
                label={zh ? '磁盘' : 'Disk'}
                valueText={`${diskPct.toFixed(0)}%`}
                subText={`${fmtBytes(res.diskUsedBytes)} / ${fmtBytes(res.diskTotalBytes)}`}
                tone={diskPct > 85 ? 'coral' : 'emerald'}
              />
            </div>
          ) : (
            <div className="flex flex-col items-start justify-center gap-3 py-6 text-xs" style={{ color: 'var(--text-secondary)' }}>
              <p>
                {profile.ops.enabled
                  ? zh
                    ? '尚未获取到宿主机资源采样，请检查 SSH 隧道或点击诊断。'
                    : 'No telemetry received yet. Check your SSH connection or run diagnostics.'
                  : zh
                  ? '此主机配置为“仅面板模式”，你可以直接打开自定义 Web 面板，或在设置中启用宿主机守护进程。'
                  : 'This profile runs in Panel-Only mode. Open Web Panels or enable the host daemon in settings.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate(profile.ops.enabled ? 'services' : 'panels')}
                className="rounded-xl border px-3.5 py-2 text-xs font-medium hover:border-[var(--border-accent)] cursor-pointer"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--accent-gold)' }}
              >
                {profile.ops.enabled ? (zh ? '前往连接诊断' : 'Open Diagnostics') : zh ? '打开自定义面板' : 'Open Web Panels'}
              </button>
            </div>
          )}
        </GlassCard>

        <GlassCard
          title={zh ? 'SSH 链路与隧道状态' : 'SSH Transport & Tunnel'}
          subtitle={connection?.message || (zh ? '动态高位回环转发 (49152-65535)' : 'Ephemeral loopback forwarding')}
          delay={0.05}
        >
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-xl border px-3 py-2" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
              <span className="flex items-center gap-2 opacity-75">
                <Wifi className="h-3.5 w-3.5" /> SSH
              </span>
              <span className="font-mono-ui font-semibold">{connection?.ssh ?? 'disconnected'}</span>
            </div>
            <div className="flex items-center justify-between rounded-xl border px-3 py-2" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
              <span className="flex items-center gap-2 opacity-75">
                <Activity className="h-3.5 w-3.5" /> Ops API
              </span>
              <span className="font-mono-ui font-semibold">{profile.ops.enabled ? connection?.ops ?? 'disconnected' : 'disabled'}</span>
            </div>
            <div className="flex items-center justify-between rounded-xl border px-3 py-2" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
              <span className="flex items-center gap-2 opacity-75">
                <Clock className="h-3.5 w-3.5" /> {zh ? '路径 / 延迟' : 'Path / RTT'}
              </span>
              <span className="font-mono-ui">
                {connection?.route ? `${connection.route.path} · ${connection.route.latencyMs ?? '--'}ms` : '--'}
              </span>
            </div>
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={onReconnect}
              className="flex-1 rounded-xl border py-2 text-xs font-medium hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            >
              {zh ? '重连隧道' : 'Reconnect'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="flex-1 rounded-xl border py-2 text-xs font-medium hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-gold)' }}
            >
              {zh ? '诊断详情' : 'Diagnostics'}
            </button>
          </div>
        </GlassCard>
      </div>

      {/* Middle Row: Services Summary + Capability Matrix */}
      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard
          title={zh ? '托管服务概览' : 'Managed Services'}
          subtitle={zh ? '来源于宿主机 /etc/canto-ops/config.yaml 白名单' : 'From host /etc/canto-ops/config.yaml allowlist'}
          delay={0.08}
          rightSlot={
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="text-xs font-medium hover:underline cursor-pointer"
              style={{ color: 'var(--accent-gold)' }}
            >
              {zh ? '管理全部 →' : 'Manage →'}
            </button>
          }
        >
          {status && status.services.length > 0 ? (
            <div className="space-y-2">
              {status.services.map((svc) => (
                <div
                  key={svc.id}
                  className="flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
                >
                  <div className="flex items-center gap-2.5">
                    <Server className="h-3.5 w-3.5 opacity-60" />
                    <div>
                      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {svc.name}
                      </div>
                      <div className="font-mono-ui text-[10.5px] opacity-55">{svc.provider}</div>
                    </div>
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      background:
                        svc.state === 'running'
                          ? 'rgba(52, 211, 153, 0.14)'
                          : svc.state === 'restarting' || svc.state === 'degraded'
                          ? 'rgba(245, 158, 11, 0.15)'
                          : 'rgba(251, 113, 133, 0.15)',
                      color:
                        svc.state === 'running'
                          ? 'var(--accent-emerald)'
                          : svc.state === 'restarting' || svc.state === 'degraded'
                          ? 'var(--accent-amber)'
                          : 'var(--accent-coral)',
                    }}
                  >
                    {svc.state}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-6 text-center text-xs opacity-60">
              {zh ? '当前主机未声明托管服务' : 'No managed services declared by this host'}
            </div>
          )}
        </GlassCard>

        <GlassCard
          title={zh ? '宿主机能力协商矩阵 (/v1/capabilities)' : 'Advertised Capability Matrix'}
          subtitle={zh ? '仅启用且可用的能力会出现在工作台中' : 'Only available & enabled capabilities surface in the UI'}
          delay={0.12}
        >
          {capabilities ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(Object.keys(capabilities.modules) as CapabilityKey[]).map((key) => {
                const cap = capabilities.modules[key];
                const degraded = !cap.available && cap.reasonCode === 'temporarily_unavailable';
                return (
                  <div
                    key={key}
                    title={cap.message || cap.reasonCode || 'available'}
                    className="flex items-center gap-2 rounded-xl border px-2.5 py-2 text-[11px]"
                    style={{
                      borderColor: cap.available
                        ? 'rgba(52, 211, 153, 0.28)'
                        : degraded
                        ? 'rgba(245, 158, 11, 0.35)'
                        : 'var(--border-subtle)',
                      background: 'var(--bg-input)',
                      opacity: cap.available || degraded ? 1 : 0.45,
                    }}
                  >
                    {cap.available ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : degraded ? (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    ) : (
                      <Shield className="h-3.5 w-3.5 shrink-0 opacity-45" />
                    )}
                    <span className="font-mono-ui truncate">{key}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-6 text-center text-xs opacity-60">
              {zh ? '等待能力协商...' : 'Awaiting capability handshake...'}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Optional Timezone Reminders Summary */}
      {profile.reminders.length > 0 && (
        <GlassCard
          title={zh ? '已配置的定时提醒 (按 IANA 时区触发)' : 'Configured Schedule Reminders'}
          delay={0.16}
          rightSlot={
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-medium hover:underline cursor-pointer"
              style={{ color: 'var(--accent-gold)' }}
            >
              {zh ? '编辑提醒 →' : 'Edit →'}
            </button>
          }
        >
          <div className="grid gap-2.5 md:grid-cols-2">
            {profile.reminders.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
              >
                <div className="flex items-center gap-2.5">
                  <Bell className="h-4 w-4" style={{ color: r.enabled ? 'var(--accent-gold)' : 'var(--text-muted)' }} />
                  <div>
                    <div className="font-semibold">{r.label}</div>
                    <div className="text-[11px] opacity-65">{r.message}</div>
                  </div>
                </div>
                <div className="font-mono-ui text-right text-[11px] opacity-75">
                  <div>{r.timeHHMM}</div>
                  <div className="text-[10px] opacity-60">{r.timezone}</div>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}
    </div>
  );
};
