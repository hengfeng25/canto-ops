import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  HelpCircle,
  Plus,
  Server,
  Shield,
  Terminal,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import type {
  HostPreset,
  InstallPreset,
  OpsConfig,
  OpsDaemonTest,
  ProfileCreateInput,
  ProfileModules,
  RemotePanel,
  SshRoute,
  SshRouteTest,
} from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface SetupWizardPageProps {
  lang: Lang;
  onComplete: (createdId: string) => void;
  onCancel?: () => void;
  onImportJson?: (raw: string) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const ACCENTS = ['#E2A458', '#6B88B8', '#34A88B', '#C96A53', '#8B79C7', '#4B8EA8'];

const PRESET_DEFAULTS: Record<HostPreset, ProfileModules> = {
  'minimal-vps': {
    services: true,
    documents: false,
    memory: false,
    model: false,
    media: false,
    messaging: false,
    logs: true,
    backups: true,
    panels: false,
  },
  'docker-systemd': {
    services: true,
    documents: true,
    memory: false,
    model: false,
    media: false,
    messaging: false,
    logs: true,
    backups: true,
    panels: true,
  },
  'resident-os': {
    services: true,
    documents: true,
    memory: true,
    model: true,
    media: true,
    messaging: true,
    logs: true,
    backups: true,
    panels: true,
  },
  'panel-only': {
    services: false,
    documents: false,
    memory: false,
    model: false,
    media: false,
    messaging: false,
    logs: false,
    backups: false,
    panels: true,
  },
  custom: {
    services: true,
    documents: true,
    memory: false,
    model: false,
    media: false,
    messaging: false,
    logs: true,
    backups: true,
    panels: true,
  },
};

export const SetupWizardPage: React.FC<SetupWizardPageProps> = ({
  lang,
  onComplete,
  onCancel,
  onImportJson,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const [step, setStep] = useState(1);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importErr, setImportErr] = useState<string | null>(null);

  // Step 1: Identity & Preset
  const [preset, setPreset] = useState<HostPreset>('resident-os');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [avatarLabel, setAvatarLabel] = useState('OS');
  const [accentColor, setAccentColor] = useState(ACCENTS[0]);

  // Step 2: SSH Route
  const [routeKind, setRouteKind] = useState<SshRoute['kind']>('tailscale');
  const [routeMode, setRouteMode] = useState<'explicit' | 'sshConfig'>('explicit');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(22);
  const [username, setUsername] = useState('opsuser');
  const [sshConfigAlias, setSshConfigAlias] = useState('');
  const [authKind, setAuthKind] = useState<'keyFile' | 'agent'>('keyFile');
  const [keyPath, setKeyPath] = useState('~/.ssh/id_ed25519');
  const [autoBindTailscale, setAutoBindTailscale] = useState(true);
  const [fingerprint, setFingerprint] = useState('');
  const [sshTesting, setSshTesting] = useState(false);
  const [sshTestRes, setSshTestRes] = useState<SshRouteTest | null>(null);

  // Step 3: Ops Daemon
  const [opsEnabled, setOpsEnabled] = useState(true);
  const [opsPort, setOpsPort] = useState(18090);
  const [tokenSource, setTokenSource] = useState<'session-bootstrap' | 'stored-token'>('session-bootstrap');
  const [bootstrapCmd, setBootstrapCmd] = useState('/usr/local/libexec/canto-ops-session');
  const [storedTokenRef, setStoredTokenRef] = useState('');
  const [snippet, setSnippet] = useState('');
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [opsTesting, setOpsTesting] = useState(false);
  const [opsTestRes, setOpsTestRes] = useState<OpsDaemonTest | null>(null);

  // Step 4: Modules & Panels
  const [modules, setModules] = useState<ProfileModules>(PRESET_DEFAULTS['resident-os']);
  const [panels, setPanels] = useState<RemotePanel[]>([]);
  const [panelName, setPanelName] = useState('');
  const [panelPort, setPanelPort] = useState(8080);
  const [panelPath, setPanelPath] = useState('/');
  const [saving, setSaving] = useState(false);

  const handleSelectPreset = (p: HostPreset) => {
    setPreset(p);
    setModules({ ...PRESET_DEFAULTS[p] });
    setOpsEnabled(p !== 'panel-only');
  };

  useEffect(() => {
    const installPreset: InstallPreset =
      preset === 'minimal-vps' || preset === 'docker-systemd' || preset === 'resident-os'
        ? preset
        : 'docker-systemd';
    getApi()
      .wizard.generateInstallSnippet(installPreset, { port: opsPort })
      .then(setSnippet)
      .catch(() => {});
  }, [preset, opsPort]);

  const buildRoute = (): SshRoute => {
    if (routeMode === 'sshConfig') {
      return {
        id: 'primary',
        label: routeKind === 'tailscale' ? 'Tailscale' : routeKind === 'lan' ? 'LAN' : 'Direct',
        kind: routeKind,
        mode: 'sshConfig',
        sshConfigAlias: sshConfigAlias.trim() || 'my-linux-host',
        auth: { kind: 'sshConfig' },
        ...(routeKind === 'tailscale' ? { autoBindTailscale } : {}),
        ...(fingerprint.trim() ? { expectedHostKeyFingerprint: fingerprint.trim() } : {}),
      };
    }
    return {
      id: 'primary',
      label: routeKind === 'tailscale' ? 'Tailscale' : routeKind === 'lan' ? 'LAN' : 'Direct',
      kind: routeKind,
      mode: 'explicit',
      host: host.trim() || '192.0.2.10',
      port: Number(port) || 22,
      username: username.trim() || 'opsuser',
      auth: authKind === 'keyFile' ? { kind: 'keyFile', keyPath: keyPath.trim() || '~/.ssh/id_ed25519' } : { kind: 'agent' },
      ...(routeKind === 'tailscale' ? { autoBindTailscale } : {}),
      ...(fingerprint.trim() ? { expectedHostKeyFingerprint: fingerprint.trim() } : {}),
    };
  };

  const buildOps = (): OpsConfig => {
    if (!opsEnabled) {
      return { enabled: false, remoteHost: '127.0.0.1', remotePort: opsPort, tokenSource: 'session-bootstrap' };
    }
    if (tokenSource === 'stored-token') {
      return {
        enabled: true,
        remoteHost: '127.0.0.1',
        remotePort: opsPort,
        tokenSource: 'stored-token',
        storedTokenRef: storedTokenRef.trim() || 'canto-host-token',
      };
    }
    return {
      enabled: true,
      remoteHost: '127.0.0.1',
      remotePort: opsPort,
      tokenSource: 'session-bootstrap',
      bootstrapCommand: bootstrapCmd.trim() || '/usr/local/libexec/canto-ops-session',
    };
  };

  const handleTestSsh = async () => {
    setSshTesting(true);
    setSshTestRes(null);
    try {
      const res = await getApi().wizard.testSshRoute(buildRoute());
      setSshTestRes(res);
    } catch (err) {
      setSshTestRes({
        ok: false,
        error: { id: 'ssh-err', label: 'SSH', status: 'failed', message: err instanceof Error ? err.message : String(err) },
      });
    } finally {
      setSshTesting(false);
    }
  };

  const handleTestOps = async () => {
    setOpsTesting(true);
    setOpsTestRes(null);
    try {
      const res = await getApi().wizard.testOpsDaemon(buildRoute(), buildOps());
      setOpsTestRes(res);
    } catch (err) {
      setOpsTestRes({
        ok: false,
        error: { id: 'ops-err', label: 'Ops Daemon', status: 'failed', message: err instanceof Error ? err.message : String(err) },
      });
    } finally {
      setOpsTesting(false);
    }
  };

  const handleAddPanel = () => {
    if (!panelName.trim()) return;
    setPanels((prev) => [
      ...prev,
      {
        id: `panel-${Date.now().toString(36)}`,
        name: panelName.trim(),
        kind: 'ssh-forward',
        remoteHost: '127.0.0.1',
        remotePort: Number(panelPort) || 8080,
        path: panelPath.startsWith('/') ? panelPath : `/${panelPath}`,
        embeddable: true,
      },
    ]);
    setPanelName('');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: ProfileCreateInput = {
        name: name.trim() || (zh ? '未命名远端主机' : 'Untitled Remote Host'),
        description: description.trim() || undefined,
        preset,
        accentColor,
        avatarLabel: (avatarLabel.trim() || name.trim().slice(0, 2) || 'CN').toUpperCase().slice(0, 2),
        routes: [buildRoute()],
        ops: buildOps(),
        modules,
        panels,
        guardrails: [],
        reminders: [],
      };
      const created = await getApi().profiles.create(payload);
      onToast('success', zh ? '主机配置已创建' : 'Host profile created', created.name);
      onComplete(created.id);
    } catch (err) {
      onToast('error', zh ? '保存失败' : 'Failed to save profile', err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const presets: { id: HostPreset; title: string; desc: string }[] = [
    {
      id: 'minimal-vps',
      title: zh ? '极简 Linux VPS (minimal-vps)' : 'Minimal Linux VPS',
      desc: zh
        ? '仅开启资源监控、指定 systemd 服务状态、受限日志与备份。零额外依赖，适合任何云服务器。'
        : 'Host metrics, allowlisted systemd status, bounded logs, and backups. Zero extra dependencies.',
    },
    {
      id: 'docker-systemd',
      title: zh ? 'Docker + Systemd 节点' : 'Docker & Systemd Stack',
      desc: zh
        ? '面向自托管小主机 / 家庭服务器，支持服务启停审批、配置文档编辑、实时日志与自定义 Web 面板。'
        : 'For home servers and mini-PCs running containers, systemd units, config docs, and web dashboards.',
    },
    {
      id: 'resident-os',
      title: zh ? 'Resident Agent OS 全能工作站' : 'Resident Agent OS Workstation',
      desc: zh
        ? '完整开启文档与护栏、Git 记忆树、模型与 YAML 调参、可选媒体库与消息桥接、自定义面板。'
        : 'Full capability suite: workspace docs & guardrails, Git memory, model/YAML tuning, optional media & IM bridge.',
    },
    {
      id: 'panel-only',
      title: zh ? '仅 SSH 面板模式 (无需安装守护进程)' : 'Panel-Only Mode (No Host Daemon)',
      desc: zh
        ? '不在远端安装任何守护进程，只利用 Canto 的高稳定 SSH 隧道内嵌或外链访问远端 WebUI / noVNC。'
        : 'No daemon needed on the server — use resilient SSH forwarding solely for embedded or external web panels.',
    },
  ];

  const stepsMeta = [
    zh ? '1. 场景预设' : '1. Preset',
    zh ? '2. SSH 连接' : '2. SSH Route',
    zh ? '3. 守护进程' : '3. Host Daemon',
    zh ? '4. 模块与面板' : '4. Modules & Panels',
    zh ? '5. 确认保存' : '5. Review & Save',
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-serif-brand text-2xl" style={{ color: 'var(--text-primary)' }}>
            {zh ? '新增远端主机' : 'Add Remote Host'}
          </h2>
          <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
            {zh
              ? '按步骤填写即可接入你的 Linux 小主机、VPS 或 AI Agent 节点，每项均附说明与实时连通性测试。'
              : 'Connect your Linux mini-PC, VPS, or self-hosted AI agent node with field guidance and live checks.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {onImportJson && (
            <button
              type="button"
              onClick={() => setImportOpen((v) => !v)}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-secondary)' }}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{zh ? '导入配置 JSON' : 'Import JSON'}</span>
            </button>
          )}
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border px-3 py-1.5 text-xs hover:bg-slate-400/10 cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              {zh ? '返回' : 'Back'}
            </button>
          )}
        </div>
      </div>

      {importOpen && onImportJson && (
        <div
          className="rounded-2xl border p-4"
          style={{ borderColor: 'var(--border-accent)', background: 'var(--bg-card)' }}
        >
          <div className="mb-2 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            {zh
              ? '粘贴任意符合 contract/host-profile.schema.json 的主机配置 JSON（仓库 examples/ 目录提供 4 份模板）：'
              : 'Paste any sanitized HostProfile JSON (4 ready templates are in examples/):'}
          </div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={5}
            placeholder='{"schemaVersion": 1, "name": "My Host", ...}'
            className="font-mono-ui w-full rounded-xl border p-3 text-xs outline-none"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)', color: 'var(--text-primary)' }}
          />
          {importErr && <div className="mt-2 text-xs text-rose-400">{importErr}</div>}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-lg px-3 py-1.5 text-xs opacity-70 hover:opacity-100 cursor-pointer"
            >
              {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={async () => {
                setImportErr(null);
                try {
                  await onImportJson(importText);
                  setImportOpen(false);
                  setImportText('');
                } catch (err) {
                  setImportErr(err instanceof Error ? err.message : String(err));
                }
              }}
              className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              {zh ? '校验并导入' : 'Validate & Import'}
            </button>
          </div>
        </div>
      )}

      {/* Stepper Bar */}
      <div className="grid grid-cols-5 gap-2">
        {stepsMeta.map((label, idx) => {
          const n = idx + 1;
          const active = step === n;
          const done = step > n;
          return (
            <button
              key={label}
              type="button"
              onClick={() => setStep(n)}
              className="rounded-xl border px-3 py-2 text-left text-[11px] font-medium transition-colors cursor-pointer"
              style={{
                borderColor: active ? 'var(--border-accent)' : 'var(--border-subtle)',
                background: active
                  ? 'rgba(226, 164, 88, 0.14)'
                  : done
                  ? 'rgba(52, 211, 153, 0.09)'
                  : 'var(--bg-card)',
                color: active
                  ? 'var(--accent-gold)'
                  : done
                  ? 'var(--accent-emerald)'
                  : 'var(--text-secondary)',
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Step 1: Preset & Identity */}
      {step === 1 && (
        <GlassCard
          title={zh ? '第一步：选择你的宿主机场景并命名' : 'Step 1: Choose Starting Preset & Identity'}
          subtitle={
            zh
              ? '不同用户需求不同——预设只决定默认开启的模块，之后每一项都可以随时单独开关。'
              : 'Presets only configure defaults — every module can be toggled independently later.'
          }
        >
          <div className="grid gap-3 md:grid-cols-2">
            {presets.map((p) => {
              const selected = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className="rounded-2xl border p-4 text-left transition-all cursor-pointer"
                  style={{
                    borderColor: selected ? 'var(--border-accent)' : 'var(--border-subtle)',
                    background: selected ? 'rgba(226, 164, 88, 0.12)' : 'var(--bg-input)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {p.title}
                    </span>
                    {selected && <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--accent-gold)' }} />}
                  </div>
                  <p className="mt-1.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {p.desc}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {zh ? '主机显示名称 *' : 'Host Display Name *'}
              </label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={zh ? '例如：客厅 Ubuntu 小主机 / 东京轻量云 VPS' : 'e.g. Home Mini PC / Tokyo Cloud VPS'}
                className="mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
            </div>
            <div>
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {zh ? '角标字母 (1-2 位)' : 'Badge Monogram (1-2 chars)'}
              </label>
              <input
                value={avatarLabel}
                maxLength={2}
                onChange={(e) => setAvatarLabel(e.target.value)}
                placeholder="OS"
                className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs uppercase outline-none"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {zh ? '备注说明（可选）' : 'Description (optional)'}
              </label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={zh ? '例如：Tailscale 异地管理 · 跑 Docker 和 Agent 服务' : 'e.g. Tailscale remote node running Docker & Agent'}
                className="mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
            </div>
            <div>
              <label className="block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {zh ? '主题标识色' : 'Accent Color'}
              </label>
              <div className="mt-2 flex gap-2">
                {ACCENTS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAccentColor(c)}
                    className="h-6 w-6 rounded-full border-2 transition-transform cursor-pointer"
                    style={{
                      background: c,
                      borderColor: accentColor === c ? '#ffffff' : 'transparent',
                      transform: accentColor === c ? 'scale(1.15)' : undefined,
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Step 2: SSH Route */}
      {step === 2 && (
        <GlassCard
          title={zh ? '第二步：填写 SSH 传输路线并测试连通性' : 'Step 2: Configure SSH Transport Route'}
          subtitle={
            zh
              ? 'Canto 使用本机原生 OpenSSH 建立加密隧道，永远不索要或存储你的宿主机 sudo 密码。'
              : 'Canto uses your native OpenSSH client for encrypted tunneling and never stores host sudo passwords.'
          }
        >
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {zh ? '网络类型' : 'Route Type'}
              </label>
              <div className="mt-1.5 flex gap-2">
                {(['tailscale', 'lan', 'direct'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setRouteKind(k)}
                    className="flex-1 rounded-xl border py-2 text-xs font-medium cursor-pointer"
                    style={{
                      borderColor: routeKind === k ? 'var(--border-accent)' : 'var(--border-subtle)',
                      background: routeKind === k ? 'rgba(226, 164, 88, 0.14)' : 'var(--bg-input)',
                      color: routeKind === k ? 'var(--accent-gold)' : 'var(--text-secondary)',
                    }}
                  >
                    {k === 'tailscale' ? 'Tailscale' : k === 'lan' ? (zh ? '局域网/网线' : 'LAN') : zh ? '公网直连' : 'Direct'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {zh ? '填写方式' : 'Configuration Mode'}
              </label>
              <div className="mt-1.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => setRouteMode('explicit')}
                  className="flex-1 rounded-xl border py-2 text-xs font-medium cursor-pointer"
                  style={{
                    borderColor: routeMode === 'explicit' ? 'var(--border-accent)' : 'var(--border-subtle)',
                    background: routeMode === 'explicit' ? 'rgba(226, 164, 88, 0.14)' : 'var(--bg-input)',
                    color: routeMode === 'explicit' ? 'var(--accent-gold)' : 'var(--text-secondary)',
                  }}
                >
                  {zh ? '手动填写 IP / 密钥' : 'Explicit Host & Key'}
                </button>
                <button
                  type="button"
                  onClick={() => setRouteMode('sshConfig')}
                  className="flex-1 rounded-xl border py-2 text-xs font-medium cursor-pointer"
                  style={{
                    borderColor: routeMode === 'sshConfig' ? 'var(--border-accent)' : 'var(--border-subtle)',
                    background: routeMode === 'sshConfig' ? 'rgba(226, 164, 88, 0.14)' : 'var(--bg-input)',
                    color: routeMode === 'sshConfig' ? 'var(--accent-gold)' : 'var(--text-secondary)',
                  }}
                >
                  {zh ? '复用 ~/.ssh/config 别名' : '~/.ssh/config Alias'}
                </button>
              </div>
            </div>
          </div>

          {routeMode === 'explicit' ? (
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <div className="md:col-span-2">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {zh ? '主机 IP 或域名 (Host) *' : 'Host IP or Hostname *'}
                </label>
                <input
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder={routeKind === 'tailscale' ? '100.64.0.10' : '192.0.2.10 or ops.example.internal'}
                  className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                />
                <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {zh
                    ? 'Tailscale 填 `tailscale ip -4` 看到的 100.x.x.x；云服务器填公网 IP 或域名。'
                    : 'Use Tailscale 100.x.x.x IP, local LAN IP, or public VPS hostname.'}
                </p>
              </div>

              <div>
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {zh ? 'SSH 端口' : 'SSH Port'}
                </label>
                <input
                  type="number"
                  value={port}
                  onChange={(e) => setPort(Number(e.target.value))}
                  className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                />
              </div>

              <div>
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {zh ? 'SSH 用户名 *' : 'SSH Username *'}
                </label>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="opsuser"
                  className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                />
              </div>

              <div>
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {zh ? '认证方式' : 'Authentication'}
                </label>
                <select
                  value={authKind}
                  onChange={(e) => setAuthKind(e.target.value as 'keyFile' | 'agent')}
                  className="mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                >
                  <option value="keyFile">{zh ? '私钥文件 (id_ed25519 / id_rsa)' : 'Private Key File'}</option>
                  <option value="agent">{zh ? '系统 SSH Agent (无需填路径)' : 'System SSH Agent'}</option>
                </select>
              </div>

              {authKind === 'keyFile' && (
                <div>
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {zh ? '私钥文件路径' : 'Private Key Path'}
                  </label>
                  <input
                    value={keyPath}
                    onChange={(e) => setKeyPath(e.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                    className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {zh ? '~/.ssh/config 中的 Host 别名 *' : 'Host Alias in ~/.ssh/config *'}
              </label>
              <input
                value={sshConfigAlias}
                onChange={(e) => setSshConfigAlias(e.target.value)}
                placeholder="prod-agent-box"
                className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
              <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh
                  ? '完美支持 ProxyJump 跳板机、自定义密钥、IdentityAgent 等高级 OpenSSH 配置。'
                  : 'Honors ProxyJump, custom IdentityFile, and SSH agent configs defined in your OpenSSH config.'}
              </p>
            </div>
          )}

          {routeKind === 'tailscale' && (
            <label className="mt-4 flex items-center gap-2.5 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={autoBindTailscale}
                onChange={(e) => setAutoBindTailscale(e.target.checked)}
              />
              <span>
                {zh
                  ? '自动绑定本机 Tailscale 源地址 (-b)：如果你同时开启代理/VPN 导致 100.x 路由黑洞，建议勾选此项'
                  : 'Auto-bind local Tailscale source IP (-b): recommended when running split-tunnel VPNs alongside Tailscale'}
              </span>
            </label>
          )}

          <div className="mt-4">
            <label className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              <Shield className="h-3.5 w-3.5" />
              <span>{zh ? '可选：预期主机 SSH 公钥指纹 (防中间人攻击)' : 'Optional: Expected SSH Host Key Fingerprint'}</span>
            </label>
            <input
              value={fingerprint}
              onChange={(e) => setFingerprint(e.target.value)}
              placeholder="SHA256:..."
              className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={sshTesting}
              onClick={handleTestSsh}
              className="flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            >
              <Wifi className="h-3.5 w-3.5" style={{ color: 'var(--accent-gold)' }} />
              <span>{sshTesting ? (zh ? '探测中...' : 'Testing...') : zh ? '测试 SSH 连通性' : 'Test SSH Connection'}</span>
            </button>

            {sshTestRes && (
              <div
                className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs"
                style={{
                  background: sshTestRes.ok ? 'rgba(52, 211, 153, 0.12)' : 'rgba(251, 113, 133, 0.12)',
                  color: sshTestRes.ok ? 'var(--accent-emerald)' : 'var(--accent-coral)',
                }}
              >
                {sshTestRes.ok ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {zh
                        ? `SSH 连通成功 · 路径 ${sshTestRes.route.path} · 延迟 ${sshTestRes.route.latencyMs ?? '--'}ms`
                        : `SSH OK · path=${sshTestRes.route.path} · ${sshTestRes.route.latencyMs ?? '--'}ms`}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4" />
                    <span>{sshTestRes.error.message}</span>
                  </>
                )}
              </div>
            )}
          </div>
        </GlassCard>
      )}

      {/* Step 3: Ops Daemon & Installer Snippet */}
      {step === 3 && (
        <GlassCard
          title={zh ? '第三步：配置宿主机运维守护进程 (canto-ops)' : 'Step 3: Configure Host Ops Daemon'}
          subtitle={
            zh
              ? '守护进程仅监听宿主机本地 127.0.0.1，不暴露公网端口；若只需访问 Web 面板可关闭此项。'
              : 'Runs loopback-only on 127.0.0.1 over SSH forwarding. Disable this if you only need Panel-Only mode.'
          }
        >
          <label className="flex items-center gap-2.5 text-xs font-medium cursor-pointer" style={{ color: 'var(--text-primary)' }}>
            <input type="checkbox" checked={opsEnabled} onChange={(e) => setOpsEnabled(e.target.checked)} />
            <span>{zh ? '启用宿主机守护进程 (完整仪表盘、服务、文档、日志、备份能力)' : 'Enable Host Ops Daemon (full metrics, services, docs, logs, backups)'}</span>
          </label>

          {opsEnabled && (
            <>
              <div className="mt-4 grid gap-4 md:grid-cols-3">
                <div>
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {zh ? '宿主机回环监听端口' : 'Remote Loopback Port'}
                  </label>
                  <input
                    type="number"
                    value={opsPort}
                    onChange={(e) => setOpsPort(Number(e.target.value) || 18090)}
                    className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                  />
                  <p className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {zh ? '本机转发端口会自动使用高位动态端口，不会冲突。' : 'Local port is dynamically allocated in 49152-65535.'}
                  </p>
                </div>

                <div>
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {zh ? '鉴权凭证获取方式' : 'Token Mode'}
                  </label>
                  <select
                    value={tokenSource}
                    onChange={(e) => setTokenSource(e.target.value as 'session-bootstrap' | 'stored-token')}
                    className="mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                  >
                    <option value="session-bootstrap">
                      {zh ? 'SSH 自动握手获取 (推荐，免手动抄 Token)' : 'SSH Session Bootstrap (Recommended)'}
                    </option>
                    <option value="stored-token">{zh ? '手动填写/本机加密保存 Token' : 'Stored Token Reference'}</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {tokenSource === 'session-bootstrap'
                      ? zh
                        ? '宿主机握手脚本路径'
                        : 'Bootstrap Command'
                      : zh
                      ? '本机 Token 标识 / 令牌'
                      : 'Stored Token Ref'}
                  </label>
                  <input
                    value={tokenSource === 'session-bootstrap' ? bootstrapCmd : storedTokenRef}
                    onChange={(e) =>
                      tokenSource === 'session-bootstrap'
                        ? setBootstrapCmd(e.target.value)
                        : setStoredTokenRef(e.target.value)
                    }
                    className="font-mono-ui mt-1.5 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                  />
                </div>
              </div>

              <div
                className="mt-4 rounded-2xl border p-3.5"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)' }}
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent-gold)' }}>
                    <Terminal className="h-3.5 w-3.5" />
                    {zh ? '宿主机一键安装命令（在 Linux 终端运行）' : 'One-Click Linux Host Install Snippet'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(snippet).catch(() => {});
                      setCopiedSnippet(true);
                      setTimeout(() => setCopiedSnippet(false), 1800);
                    }}
                    className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] hover:bg-slate-400/10 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {copiedSnippet ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedSnippet ? (zh ? '已复制' : 'Copied') : zh ? '复制命令' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="font-mono-ui overflow-x-auto text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {snippet}
                </pre>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={opsTesting}
                  onClick={handleTestOps}
                  className="flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold hover:border-[var(--border-accent)] cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                >
                  <Server className="h-3.5 w-3.5" style={{ color: 'var(--accent-gold)' }} />
                  <span>{opsTesting ? (zh ? '探测中...' : 'Testing...') : zh ? '测试守护进程与能力协商' : 'Test Daemon & Capabilities'}</span>
                </button>

                {opsTestRes && (
                  <div
                    className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs"
                    style={{
                      background: opsTestRes.ok ? 'rgba(52, 211, 153, 0.12)' : 'rgba(251, 113, 133, 0.12)',
                      color: opsTestRes.ok ? 'var(--accent-emerald)' : 'var(--accent-coral)',
                    }}
                  >
                    {opsTestRes.ok ? (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        <span>
                          {zh
                            ? `握手成功 · daemon ${opsTestRes.health.daemonVersion} · hostId=${opsTestRes.health.hostId}`
                            : `Verified · daemon ${opsTestRes.health.daemonVersion} · hostId=${opsTestRes.health.hostId}`}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-4 w-4" />
                        <span>{opsTestRes.error.message}</span>
                      </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </GlassCard>
      )}

      {/* Step 4: Modules & Custom Web Panels */}
      {step === 4 && (
        <div className="space-y-4">
          <GlassCard
            title={zh ? '第四步：按需开关功能模块' : 'Step 4: Enable Only the Modules You Need'}
            subtitle={
              zh
                ? '侧边栏只会显示你勾选且宿主机已声明支持的功能，保持界面极简清爽。'
                : 'The sidebar only renders modules enabled here and advertised by your host daemon.'
            }
          >
            <div className="grid gap-2.5 sm:grid-cols-3">
              {(Object.keys(modules) as (keyof ProfileModules)[]).map((key) => (
                <label
                  key={key}
                  className="flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs cursor-pointer"
                  style={{
                    borderColor: modules[key] ? 'var(--border-accent)' : 'var(--border-subtle)',
                    background: modules[key] ? 'rgba(226, 164, 88, 0.08)' : 'var(--bg-input)',
                  }}
                >
                  <span className="font-mono-ui font-medium" style={{ color: 'var(--text-primary)' }}>
                    {key}
                  </span>
                  <input
                    type="checkbox"
                    checked={modules[key]}
                    onChange={(e) => setModules((m) => ({ ...m, [key]: e.target.checked }))}
                  />
                </label>
              ))}
            </div>
          </GlassCard>

          <GlassCard
            title={zh ? '可选：添加自定义远端 Web 面板 (通过 SSH 隧道安全内嵌)' : 'Optional: Add Custom SSH-Forwarded Web Panels'}
            subtitle={
              zh
                ? '例如 Resident Console (18082)、noVNC (6080)、Grafana (3000) 或任何仅监听宿主机 127.0.0.1 的 Web 服务。'
                : 'Embed any localhost-bound web UI on your server (Agent Console, noVNC, Grafana, Portainer, etc.).'
            }
          >
            <div className="grid gap-2.5 md:grid-cols-4">
              <input
                value={panelName}
                onChange={(e) => setPanelName(e.target.value)}
                placeholder={zh ? '面板名称，如 Console' : 'Panel Name, e.g. Grafana'}
                className="rounded-xl border px-3 py-2 text-xs outline-none md:col-span-2"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
              <input
                type="number"
                value={panelPort}
                onChange={(e) => setPanelPort(Number(e.target.value))}
                placeholder="8080"
                className="font-mono-ui rounded-xl border px-3 py-2 text-xs outline-none"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
              <button
                type="button"
                onClick={handleAddPanel}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{zh ? '添加面板' : 'Add Panel'}</span>
              </button>
            </div>
            {panels.length > 0 && (
              <div className="mt-3 space-y-2">
                {panels.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-xl border px-3 py-2 text-xs"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
                  >
                    <div>
                      <span className="font-semibold">{p.name}</span>
                      <span className="font-mono-ui ml-2 opacity-60">
                        {p.kind === 'ssh-forward' ? `127.0.0.1:${p.remotePort}${p.path}` : p.directUrl}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPanels((prev) => prev.filter((x) => x.id !== p.id))}
                      className="text-rose-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Step 5: Review & Save */}
      {step === 5 && (
        <GlassCard
          title={zh ? '第五步：确认主机配置并进入工作台' : 'Step 5: Review & Save Host Profile'}
          subtitle={
            zh
              ? '保存后你可以随时在“配置与设置”页补充备用路线、自定义护栏规则和时区提醒。'
              : 'You can add fallback routes, custom guardrail rules, and timezone reminders anytime in Profile Settings.'
          }
        >
          <div className="grid gap-3 text-xs md:grid-cols-2">
            <div className="rounded-xl border p-3.5" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
              <div className="text-[11px] opacity-60">{zh ? '名称与预设' : 'Name & Preset'}</div>
              <div className="mt-1 font-semibold">
                {name.trim() || (zh ? '未命名远端主机' : 'Untitled Remote Host')} · <span className="font-mono-ui">{preset}</span>
              </div>
            </div>
            <div className="rounded-xl border p-3.5" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
              <div className="text-[11px] opacity-60">{zh ? 'SSH 路线' : 'Primary SSH Route'}</div>
              <div className="font-mono-ui mt-1">
                {routeMode === 'sshConfig'
                  ? `ssh ${sshConfigAlias || 'my-linux-host'}`
                  : `${username}@${host || '192.0.2.10'}:${port}`}
              </div>
            </div>
            <div className="rounded-xl border p-3.5" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
              <div className="text-[11px] opacity-60">{zh ? '宿主机守护进程' : 'Host Ops Daemon'}</div>
              <div className="font-mono-ui mt-1">
                {opsEnabled ? `127.0.0.1:${opsPort} (${tokenSource})` : zh ? '已关闭（仅面板模式）' : 'Disabled (Panel-Only)'}
              </div>
            </div>
            <div className="rounded-xl border p-3.5" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}>
              <div className="text-[11px] opacity-60">{zh ? '启用模块数' : 'Enabled Modules'}</div>
              <div className="mt-1">
                {Object.entries(modules)
                  .filter(([, v]) => v)
                  .map(([k]) => k)
                  .join(', ')}
              </div>
            </div>
          </div>

          <div
            className="mt-4 flex items-start gap-2.5 rounded-xl border p-3 text-[11.5px]"
            style={{ borderColor: 'var(--border-subtle)', background: 'rgba(133, 160, 204, 0.08)', color: 'var(--text-secondary)' }}
          >
            <HelpCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent-periwinkle)' }} />
            <span>
              {zh
                ? '提示：Canto 绝不会修改你的其他桌面软件或占用固定本地端口，所有配置独立保存在 %APPDATA%\\CantoOps 下。'
                : 'Note: Canto isolates its data under %APPDATA%\\CantoOps and allocates ephemeral local ports to stay conflict-free.'}
            </span>
          </div>
        </GlassCard>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          disabled={step === 1}
          onClick={() => setStep((s) => Math.max(1, s - 1))}
          className="flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-medium disabled:opacity-35 cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{zh ? '上一步' : 'Previous'}</span>
        </button>

        {step < 5 ? (
          <button
            type="button"
            onClick={() => setStep((s) => Math.min(5, s + 1))}
            className="flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-semibold text-white cursor-pointer"
            style={{ background: '#c9853b' }}
          >
            <span>{zh ? '下一步' : 'Next'}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-semibold text-white cursor-pointer"
            style={{ background: 'linear-gradient(135deg, #d79647 0%, #b56e2a 100%)' }}
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存并打开控制台' : 'Save & Launch Console'}</span>
          </button>
        )}
      </div>
    </div>
  );
};
