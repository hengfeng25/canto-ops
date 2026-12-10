import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Square,
  Stethoscope,
} from 'lucide-react';
import type {
  ActionRequest,
  Capabilities,
  ConnectionDiagnosis,
  HostProfile,
  HostStatus,
  PreparedAction,
} from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import { StatusPill } from '@renderer/components/UiPrimitives';
import type { Lang } from '@renderer/lib/i18n';

interface ServicesPageProps {
  lang: Lang;
  profile: HostProfile;
  status: HostStatus | null;
  capabilities: Capabilities | null;
  onRefresh: () => void;
  onRequestApproval: (prepared: PreparedAction) => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const ServicesPage: React.FC<ServicesPageProps> = ({
  lang,
  profile,
  status,
  capabilities,
  onRefresh,
  onRequestApproval,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const [diag, setDiag] = useState<ConnectionDiagnosis | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);

  const prepare = async (key: string, req: ActionRequest) => {
    setPreparingId(key);
    try {
      const prepared = await getApi().host.prepareAction(profile.id, req);
      onRequestApproval(prepared);
    } catch (err) {
      onToast('error', zh ? '操作预检失败' : 'Action prepare failed', err instanceof Error ? err.message : String(err));
    } finally {
      setPreparingId(null);
    }
  };

  const runDiagnose = async () => {
    setDiagBusy(true);
    try {
      const res = await getApi().connection.diagnose(profile.id);
      setDiag(res);
    } catch (err) {
      onToast('error', zh ? '诊断失败' : 'Diagnostics failed', err instanceof Error ? err.message : String(err));
    } finally {
      setDiagBusy(false);
    }
  };

  const exportDiag = async () => {
    try {
      const json = await getApi().diagnostics.exportRedacted(profile.id);
      await navigator.clipboard?.writeText(json);
      onToast(
        'success',
        zh ? '已复制脱敏诊断报告' : 'Redacted diagnostics copied',
        zh ? '所有密钥与令牌均已自动脱敏' : 'All credentials and tokens stripped',
      );
    } catch (err) {
      onToast('error', zh ? '导出失败' : 'Export failed', err instanceof Error ? err.message : String(err));
    }
  };

  const canShutdown = Boolean(capabilities?.modules.hostShutdown?.available);

  return (
    <div className="space-y-4 pb-8">
      <GlassCard
        heroBeam
        title={zh ? '服务与容器生命周期' : 'Services & Container Lifecycle'}
        subtitle={
          zh
            ? '所有写操作严格受宿主机 config.yaml 白名单控制，并强制经过二阶段确认弹窗。'
            : 'All write verbs are policy-gated on the host and executed via two-phase prepare/commit approval.'
        }
        rightSlot={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onRefresh}
              className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{zh ? '刷新状态' : 'Refresh'}</span>
            </button>
            {canShutdown && (
              <button
                type="button"
                disabled={preparingId === 'host.shutdown'}
                onClick={() => prepare('host.shutdown', { kind: 'host.shutdown' })}
                className="btn-canto-danger flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer"
              >
                <Power className="h-3.5 w-3.5" />
                <span>{zh ? '安全关机' : 'Graceful Shutdown'}</span>
              </button>
            )}
          </div>
        }
      >
        {status && status.services.length > 0 ? (
          <div className="-mx-2 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {status.services.map((svc) => {
              const inCooldown = Boolean(svc.cooldownUntil && new Date(svc.cooldownUntil).getTime() > Date.now());
              return (
                <div
                  key={svc.id}
                  className="canto-row flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-3.5"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {svc.name}
                      </span>
                      <span
                        className="font-mono-ui rounded-md px-1.5 py-0.5 text-[10px]"
                        style={{ background: 'var(--bg-input)', color: 'var(--text-muted)' }}
                      >
                        {svc.provider}
                      </span>
                      <StatusPill state={svc.state} />
                    </div>
                    {svc.message && (
                      <div className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {svc.message}
                      </div>
                    )}
                    {inCooldown && (
                      <div className="font-mono-ui mt-1 text-[11px]" style={{ color: 'var(--accent-amber)' }}>
                        {zh ? `冷却保护生效至 ${svc.cooldownUntil}` : `Cooldown active until ${svc.cooldownUntil}`}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {svc.allowStart && (
                      <button
                        type="button"
                        disabled={Boolean(preparingId) || inCooldown}
                        onClick={() => prepare(`${svc.id}:start`, { kind: 'service.start', serviceId: svc.id })}
                        className="btn-canto-secondary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
                        style={{ color: 'var(--accent-emerald)' }}
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{zh ? '启动' : 'Start'}</span>
                      </button>
                    )}
                    {svc.allowRestart && (
                      <button
                        type="button"
                        disabled={Boolean(preparingId) || inCooldown}
                        onClick={() => prepare(`${svc.id}:restart`, { kind: 'service.restart', serviceId: svc.id })}
                        className="btn-canto-secondary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
                        style={{ color: 'var(--accent-gold)' }}
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        <span>{zh ? '重启' : 'Restart'}</span>
                      </button>
                    )}
                    {svc.allowStop && (
                      <button
                        type="button"
                        disabled={Boolean(preparingId) || inCooldown}
                        onClick={() => prepare(`${svc.id}:stop`, { kind: 'service.stop', serviceId: svc.id })}
                        className="btn-canto-danger flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
                      >
                        <Square className="h-3 w-3" />
                        <span>{zh ? '停止' : 'Stop'}</span>
                      </button>
                    )}
                    {!svc.allowStart && !svc.allowRestart && !svc.allowStop && (
                      <span className="font-mono-ui text-[11px] opacity-45">{zh ? '只读监控' : 'Read-only'}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-8 text-center text-xs opacity-60">
            {zh ? '宿主机未配置任何受管服务。' : 'No services configured in host config.yaml.'}
          </div>
        )}
      </GlassCard>

      <GlassCard
        title={zh ? '连接诊断与脱敏排错包' : 'Connection Diagnostics & Redacted Export'}
        subtitle={zh ? '逐层分离探测 SSH 路由、动态端口转发、守护进程健康与能力协商' : 'Isolates SSH, forwarding, daemon auth, and capability checks'}
        delay={0.08}
        rightSlot={
          <div className="flex gap-2">
            <button
              type="button"
              disabled={diagBusy}
              onClick={runDiagnose}
              className="btn-canto-primary flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <Stethoscope className="h-3.5 w-3.5" />
              <span>{diagBusy ? (zh ? '诊断中...' : 'Running...') : zh ? '运行全链路诊断' : 'Run Diagnostics'}</span>
            </button>
            <button
              type="button"
              onClick={exportDiag}
              className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{zh ? '复制脱敏报告' : 'Copy Redacted JSON'}</span>
            </button>
          </div>
        }
      >
        {diag ? (
          <div className="-mx-2 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {diag.checks.map((c) => (
              <div
                key={c.id}
                className="canto-row flex items-start justify-between gap-3 rounded-xl px-3 py-3 text-xs"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div className="flex items-start gap-2.5">
                  {c.status === 'passed' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      style={{ color: c.status === 'failed' ? 'var(--accent-coral)' : 'var(--accent-amber)' }}
                    />
                  )}
                  <div>
                    <div className="font-semibold">{c.label}</div>
                    <div className="mt-0.5 opacity-70">{c.message}</div>
                  </div>
                </div>
                <StatusPill state={c.status} />
              </div>
            ))}
          </div>
        ) : (
          <div className="py-6 text-center text-xs opacity-55">
            {zh ? '点击上方“运行全链路诊断”逐层核验 SSH 隧道与守护进程状态。' : 'Click Run Diagnostics to inspect every transport & API layer.'}
          </div>
        )}
      </GlassCard>
    </div>
  );
};
