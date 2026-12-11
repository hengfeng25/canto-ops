import React, { useEffect, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  Bell,
  Clock,
  FileCode2,
  MessageSquare,
  Monitor,
  RefreshCw,
  Server,
  Sparkles,
  Terminal,
  Wifi,
} from 'lucide-react';
import type {
  Capabilities,
  CapabilityKey,
  ConnectionState,
  HostProfile,
  HostStatus,
  Reminder,
} from '@shared/types';
import { GlassCard } from '@renderer/components/GlassCard';
import { RingGauge } from '@renderer/components/RingGauge';
import { Sparkline } from '@renderer/components/Sparkline';
import { AnimatedNumber, StatusPill } from '@renderer/components/UiPrimitives';
import type { NavId } from '@renderer/components/Sidebar';
import type { Lang } from '@renderer/lib/i18n';

export interface TelemetryHistory {
  cpu: number[];
  mem: number[];
  disk: number[];
}

interface OverviewPageProps {
  lang: Lang;
  profile: HostProfile;
  connection: ConnectionState | null;
  status: HostStatus | null;
  capabilities: Capabilities | null;
  telemetryHistory?: TelemetryHistory;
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

function computeReminderCountdown(reminder: Reminder, nowMs: number, zh: boolean): string | null {
  if (!reminder.enabled || !/^\d{2}:\d{2}$/.test(reminder.timeHHMM)) return null;
  try {
    const [targetH, targetM] = reminder.timeHHMM.split(':').map(Number);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: reminder.timezone,
      hour12: false,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(nowMs));
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const curDow = weekdayMap[map.weekday] ?? 0;
    const curH = Number(map.hour) % 24;
    const curM = Number(map.minute);
    const curTotal = curH * 60 + curM;
    const targetTotal = targetH * 60 + targetM;
    const days = reminder.daysOfWeek.length > 0 ? reminder.daysOfWeek : [0, 1, 2, 3, 4, 5, 6];

    let bestDiff = Infinity;
    for (let offset = 0; offset <= 7; offset++) {
      const dow = (curDow + offset) % 7;
      if (!days.includes(dow as Reminder['daysOfWeek'][number])) continue;
      const diff = offset * 1440 + (targetTotal - curTotal);
      if (diff > 0 && diff < bestDiff) {
        bestDiff = diff;
        break;
      }
    }
    if (!Number.isFinite(bestDiff)) return null;
    const h = Math.floor(bestDiff / 60);
    const m = bestDiff % 60;
    if (zh) return h > 0 ? `还有 ${h}h ${m}m` : `还有 ${m} 分钟`;
    return h > 0 ? `in ${h}h ${m}m` : `in ${m}m`;
  } catch {
    return null;
  }
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  lang,
  profile,
  connection,
  status,
  capabilities,
  telemetryHistory,
  onRefresh,
  onReconnect,
  onNavigate,
}) => {
  const zh = lang === 'zh-CN';
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const res = status?.resources;
  const memPct = res && res.memoryTotalBytes > 0 ? (res.memoryUsedBytes / res.memoryTotalBytes) * 100 : 0;
  const diskPct = res && res.diskTotalBytes > 0 ? (res.diskUsedBytes / res.diskTotalBytes) * 100 : 0;
  const cpuPct = res?.cpuPercent ?? 0;
  const runningCount = status?.services.filter((s) => s.state === 'running').length ?? 0;
  const totalCount = status?.services.length ?? 0;
  const connPhase = connection?.phase ?? 'disconnected';

  const allQuickJumps: {
    nav: NavId;
    label: string;
    icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
    enabled: boolean;
  }[] = [
    { nav: 'messaging', label: zh ? '消息桥接' : 'Messaging', icon: MessageSquare, enabled: profile.modules.messaging },
    { nav: 'shortcuts', label: zh ? '趣味指令台' : 'Action Deck', icon: Sparkles, enabled: profile.modules.shortcuts !== false },
    { nav: 'panels', label: zh ? '内嵌面板' : 'Web Panels', icon: Monitor, enabled: profile.modules.panels },
    { nav: 'documents', label: zh ? '文档与护栏' : 'Documents', icon: FileCode2, enabled: profile.modules.documents },
    { nav: 'logs', label: zh ? '实时日志' : 'Live Logs', icon: Terminal, enabled: profile.modules.logs },
    { nav: 'backups', label: zh ? '快照备份' : 'Backups', icon: Archive, enabled: profile.modules.backups },
  ];
  const quickJumps = allQuickJumps.filter((x) => x.enabled);

  return (
    <div className="space-y-4 pb-8">
      {/* Row 1: Asymmetric 8 + 4 Hero Bento Grid */}
      <div className="grid gap-4 lg:grid-cols-12">
        <GlassCard className="lg:col-span-8" heroBeam delay={0.02}>
          {/* Editorial Host Header */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="font-serif-brand truncate text-2xl tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  {status?.hostname || profile.name}
                </h2>
                <StatusPill state={profile.ops.enabled ? connPhase : 'connected'} label={profile.ops.enabled ? undefined : 'panel-only'} />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                <span className="font-mono-ui">{profile.preset}</span>
                {status && (
                  <>
                    <span className="opacity-35">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {zh ? '运行' : 'Uptime'} {fmtUptime(status.uptimeSeconds, zh)}
                    </span>
                    <span className="opacity-35">·</span>
                    <span className="font-mono-ui">
                      {runningCount}/{totalCount} {zh ? '服务正常' : 'healthy'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{zh ? '刷新遥测' : 'Refresh'}</span>
            </button>
          </div>

          <div className="my-4 h-px w-full" style={{ background: 'var(--border-hairline)' }} />

          {profile.ops.enabled && res ? (
            <div className="grid grid-cols-3 gap-4 py-1">
              <div className="flex flex-col items-center gap-2">
                <RingGauge
                  percent={cpuPct}
                  label="CPU"
                  subText={zh ? '实时负载' : 'Live Load'}
                  tone={cpuPct > 85 ? 'coral' : 'periwinkle'}
                />
                {telemetryHistory && telemetryHistory.cpu.length > 0 && (
                  <Sparkline
                    values={telemetryHistory.cpu}
                    stroke={cpuPct > 85 ? 'var(--accent-coral)' : 'var(--accent-periwinkle)'}
                    label="CPU trend"
                  />
                )}
              </div>
              <div className="flex flex-col items-center gap-2">
                <RingGauge
                  percent={memPct}
                  label={zh ? '内存' : 'Memory'}
                  subText={`${fmtBytes(res.memoryUsedBytes)} / ${fmtBytes(res.memoryTotalBytes)}`}
                  tone={memPct > 85 ? 'coral' : 'gold'}
                />
                {telemetryHistory && telemetryHistory.mem.length > 0 && (
                  <Sparkline
                    values={telemetryHistory.mem}
                    stroke={memPct > 85 ? 'var(--accent-coral)' : 'var(--accent-gold)'}
                    label="Memory trend"
                  />
                )}
              </div>
              <div className="flex flex-col items-center gap-2">
                <RingGauge
                  percent={diskPct}
                  label={zh ? '磁盘' : 'Disk'}
                  subText={`${fmtBytes(res.diskUsedBytes)} / ${fmtBytes(res.diskTotalBytes)}`}
                  tone={diskPct > 85 ? 'coral' : 'emerald'}
                />
                {telemetryHistory && telemetryHistory.disk.length > 0 && (
                  <Sparkline
                    values={telemetryHistory.disk}
                    stroke={diskPct > 85 ? 'var(--accent-coral)' : 'var(--accent-emerald)'}
                    label="Disk trend"
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start justify-center gap-3 py-6 text-xs" style={{ color: 'var(--text-secondary)' }}>
              <p>
                {profile.ops.enabled
                  ? zh
                    ? '等待宿主机回传实时资源采样，或点击右侧查看链路诊断。'
                    : 'Waiting for host telemetry over the SSH tunnel.'
                  : zh
                  ? '当前为仅面板模式（无需宿主机守护进程），可直接打开自定义 Web 面板。'
                  : 'Running in Panel-Only mode. Open Web Panels directly.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate(profile.ops.enabled ? 'services' : 'panels')}
                className="btn-canto-primary rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                {profile.ops.enabled ? (zh ? '查看连接诊断' : 'Open Diagnostics') : zh ? '打开自定义面板' : 'Open Panels'}
              </button>
            </div>
          )}
        </GlassCard>

        {/* Right 4-Col SSH Link Vitality Card */}
        <GlassCard
          className="lg:col-span-4"
          title={zh ? '隧道链路状态' : 'SSH Tunnel Vitality'}
          subtitle={zh ? '高位动态回环端口 · 零公网暴露' : 'Ephemeral loopback · Zero public ports'}
          delay={0.07}
        >
          {/* Visual 3-Stage Tunnel Topology Strip */}
          <div
            className="flex items-center justify-between rounded-xl px-3 py-2.5 text-[10.5px]"
            style={{ background: 'var(--bg-input)', border: '1px solid var(--border-hairline)' }}
          >
            <span className="font-mono-ui opacity-80">127.0.0.1</span>
            <span
              className="mx-2 h-px flex-1 border-t border-dashed"
              style={{ borderColor: connPhase === 'connected' ? 'var(--accent-emerald)' : 'var(--border-strong)' }}
            />
            <span
              className="font-mono-ui rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
              style={{
                background: 'rgba(132, 165, 219, 0.14)',
                color: 'var(--accent-periwinkle)',
              }}
            >
              {connection?.route?.path === 'derp' ? 'DERP' : 'SSH'}
            </span>
            <span
              className="mx-2 h-px flex-1 border-t border-dashed"
              style={{ borderColor: connPhase === 'connected' ? 'var(--accent-gold)' : 'var(--border-strong)' }}
            />
            <span className="font-mono-ui opacity-80">:{profile.ops.remotePort ?? 18090}</span>
          </div>

          {/* Hairline Telemetry Rows */}
          <div className="mt-3 flex-1 divide-y text-xs" style={{ borderColor: 'var(--border-hairline)' }}>
            <div className="flex items-center justify-between py-2.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <span className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                <Wifi className="h-3.5 w-3.5 opacity-70" /> SSH 传输层
              </span>
              <StatusPill state={connection?.ssh ?? 'disconnected'} />
            </div>
            <div className="flex items-center justify-between py-2.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Ops API</span>
              <StatusPill state={profile.ops.enabled ? connection?.ops ?? 'disconnected' : 'ok'} label={profile.ops.enabled ? undefined : 'off'} />
            </div>
            <div className="flex items-center justify-between py-2.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <span style={{ color: 'var(--text-secondary)' }}>{zh ? '链路延迟' : 'Latency'}</span>
              {connection?.route?.latencyMs != null ? (
                <AnimatedNumber value={connection.route.latencyMs} suffix=" ms" className="text-xs font-semibold" />
              ) : (
                <span className="font-mono-ui opacity-45">--</span>
              )}
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={onReconnect}
              className="btn-canto-secondary flex-1 rounded-xl py-2 text-xs font-medium cursor-pointer"
            >
              {zh ? '重连隧道' : 'Reconnect'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="btn-canto-primary flex-1 rounded-xl py-2 text-xs font-semibold cursor-pointer"
            >
              {zh ? '全链路诊断' : 'Diagnose'}
            </button>
          </div>
        </GlassCard>
      </div>

      {/* Row 2: Asymmetric 7 + 5 Bento Grid */}
      <div className="grid gap-4 lg:grid-cols-12">
        <GlassCard
          className="lg:col-span-7"
          title={zh ? '托管服务实时状态' : 'Managed Services'}
          subtitle={zh ? '受宿主机 /etc/canto-ops/config.yaml 白名单管控' : 'Governed by host config.yaml allowlist'}
          delay={0.11}
          rightSlot={
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="btn-canto-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--accent-gold)' }}
            >
              <span>{zh ? '管理全部' : 'Manage'}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          }
        >
          {status && status.services.length > 0 ? (
            <div className="-mx-2 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
              {status.services.map((svc) => (
                <div
                  key={svc.id}
                  onClick={() => onNavigate('services')}
                  className="canto-row flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-2.5 text-xs"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Server className="h-3.5 w-3.5 shrink-0 opacity-55" />
                    <div className="min-w-0">
                      <div className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                        {svc.name}
                      </div>
                      <div className="font-mono-ui text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {svc.provider} · {svc.id}
                      </div>
                    </div>
                  </div>
                  <StatusPill state={svc.state} />
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-xs opacity-55">
              {zh ? '当前主机未声明托管服务' : 'No managed services advertised'}
            </div>
          )}
        </GlassCard>

        <GlassCard
          className="lg:col-span-5"
          title={zh ? '能力协商矩阵' : 'Capability Matrix'}
          subtitle={zh ? '实时响应 /v1/capabilities 硬件状态灯' : 'Live /v1/capabilities status ledger'}
          delay={0.15}
        >
          {capabilities ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-0.5">
              {(Object.keys(capabilities.modules) as CapabilityKey[]).map((key) => {
                const cap = capabilities.modules[key];
                const degraded = !cap.available && cap.reasonCode === 'temporarily_unavailable';
                const ledColor = cap.available
                  ? 'var(--accent-emerald)'
                  : degraded
                  ? 'var(--accent-amber)'
                  : 'var(--text-muted)';
                return (
                  <div
                    key={key}
                    title={cap.message || cap.reasonCode || 'available'}
                    className="flex items-center justify-between border-b pb-2 text-[11.5px]"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      opacity: cap.available || degraded ? 1 : 0.42,
                    }}
                  >
                    <span className="font-mono-ui truncate" style={{ color: 'var(--text-primary)' }}>
                      {key}
                    </span>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        background: ledColor,
                        boxShadow: cap.available ? `0 0 8px ${ledColor}` : undefined,
                      }}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-8 text-center text-xs opacity-55">
              {zh ? '等待能力协商...' : 'Awaiting capabilities...'}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Row 3: Quick Action Bar + Live Reminder Countdown */}
      <div className="grid gap-4 lg:grid-cols-12">
        {quickJumps.length > 0 && (
          <GlassCard className={profile.reminders.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} delay={0.18}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                {zh ? '快捷直达 (按 Ctrl+K 呼出全局指令栏)' : 'Quick Jump (Press Ctrl+K for Command Palette)'}
              </span>
              <div className="flex flex-wrap gap-2">
                {quickJumps.map((q) => {
                  const Icon = q.icon;
                  return (
                    <button
                      key={q.nav}
                      type="button"
                      onClick={() => onNavigate(q.nav)}
                      className="btn-canto-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      <Icon className="h-3.5 w-3.5" style={{ color: 'var(--accent-gold)' }} />
                      <span>{q.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </GlassCard>
        )}

        {profile.reminders.length > 0 && (
          <GlassCard className="lg:col-span-5" delay={0.2}>
            <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
              {profile.reminders.map((r) => {
                const countdown = computeReminderCountdown(r, nowMs, zh);
                return (
                  <div
                    key={r.id}
                    onClick={() => onNavigate('settings')}
                    className="canto-row flex cursor-pointer items-center justify-between gap-3 rounded-lg px-1.5 py-1.5 text-xs"
                    style={{ borderColor: 'var(--border-hairline)' }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Bell className="h-3.5 w-3.5 shrink-0" style={{ color: r.enabled ? 'var(--accent-gold)' : 'var(--text-muted)' }} />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{r.label}</div>
                        <div className="truncate text-[10.5px] opacity-60">{r.message}</div>
                      </div>
                    </div>
                    <div className="font-mono-ui shrink-0 text-right text-[11px]">
                      <div style={{ color: 'var(--accent-gold)' }}>{r.timeHHMM}</div>
                      <div className="text-[9.5px] opacity-70" style={{ color: countdown ? 'var(--accent-emerald)' : 'var(--text-muted)' }}>
                        {countdown ?? r.timezone}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        )}
      </div>
    </div>
  );
};
