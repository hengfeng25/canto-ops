import React, { useState } from 'react';
import { Bell, Copy, Plus, Save, Trash2, Upload } from 'lucide-react';
import type {
  DayOfWeek,
  GlobalSettings,
  HostProfile,
  ProfileModules,
  ProfilePatch,
  Reminder,
  RemotePanel,
} from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import { CantoSwitch } from '@renderer/components/UiPrimitives';
import { playUiSound } from '@renderer/lib/sound';
import type { Lang } from '@renderer/lib/i18n';

interface ProfileSettingsPageProps {
  lang: Lang;
  profile: HostProfile;
  globalSettings: GlobalSettings;
  onUpdateProfile: (patch: ProfilePatch) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onImportProfile: (raw: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<GlobalSettings>) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const ProfileSettingsPage: React.FC<ProfileSettingsPageProps> = ({
  lang,
  profile,
  globalSettings,
  onUpdateProfile,
  onDeleteProfile,
  onImportProfile,
  onUpdateSettings,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const [name, setName] = useState(profile.name);
  const [desc, setDesc] = useState(profile.description ?? '');
  const [modules, setModules] = useState<ProfileModules>({
    shortcuts: true,
    ...profile.modules,
  });
  const [panels, setPanels] = useState<RemotePanel[]>([...profile.panels]);
  const [reminders, setReminders] = useState<Reminder[]>([...profile.reminders]);
  const [newPanelName, setNewPanelName] = useState('');
  const [newPanelPort, setNewPanelPort] = useState(8080);
  const [newRemLabel, setNewRemLabel] = useState('');
  const [newRemTime, setNewRemTime] = useState('22:00');
  const [newRemTz, setNewRemTz] = useState('Asia/Shanghai');
  const [newRemMsg, setNewRemMsg] = useState('');
  const [importJson, setImportJson] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onUpdateProfile({
        name: name.trim() || profile.name,
        description: desc.trim() || undefined,
        modules,
        panels,
        reminders,
      });
      onToast('success', zh ? '主机配置已更新' : 'Profile updated');
    } catch (err) {
      onToast('error', zh ? '保存失败' : 'Update failed', err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    try {
      const json = await getApi().profiles.exportSanitized(profile.id);
      await navigator.clipboard?.writeText(json);
      onToast(
        'success',
        zh ? '已复制脱敏配置 JSON' : 'Sanitized Profile JSON copied',
        zh ? '已自动移除私钥路径与凭证引用，可直接分享给团队或社区' : 'Key paths and secret references removed cleanly',
      );
    } catch (err) {
      onToast('error', zh ? '导出失败' : 'Export failed', err instanceof Error ? err.message : String(err));
    }
  };

  const addPanel = () => {
    if (!newPanelName.trim()) return;
    setPanels((prev) => [
      ...prev,
      {
        id: `panel-${Date.now().toString(36)}`,
        name: newPanelName.trim(),
        kind: 'ssh-forward',
        remoteHost: '127.0.0.1',
        remotePort: Number(newPanelPort) || 8080,
        path: '/',
        embeddable: true,
      },
    ]);
    setNewPanelName('');
  };

  const addReminder = () => {
    if (!newRemLabel.trim()) return;
    const allDays: DayOfWeek[] = [0, 1, 2, 3, 4, 5, 6];
    setReminders((prev) => [
      ...prev,
      {
        id: `rem-${Date.now().toString(36)}`,
        label: newRemLabel.trim(),
        enabled: true,
        timeHHMM: /^\d{2}:\d{2}$/.test(newRemTime) ? newRemTime : '22:00',
        timezone: newRemTz.trim() || 'UTC',
        daysOfWeek: allDays,
        message: newRemMsg.trim() || newRemLabel.trim(),
      },
    ]);
    setNewRemLabel('');
    setNewRemMsg('');
  };

  return (
    <div className="space-y-4 pb-10">
      <GlassCard
        heroBeam
        title={zh ? '当前主机配置与模块开关' : 'Active Profile & Module Toggles'}
        subtitle={`id: ${profile.id} · preset: ${profile.preset}`}
        rightSlot={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{zh ? '导出脱敏 JSON' : 'Export Sanitized'}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="btn-canto-primary flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{zh ? '保存配置' : 'Save Profile'}</span>
            </button>
          </div>
        }
      >
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="text-xs opacity-65">{zh ? '主机名称' : 'Profile Name'}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="canto-input mt-1.5 w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="text-xs opacity-65">{zh ? '描述备注' : 'Description'}</label>
            <input
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              className="canto-input mt-1.5 w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>
        </div>

        <div className="mt-5 grid gap-x-6 gap-y-2 border-t pt-4 sm:grid-cols-3" style={{ borderColor: 'var(--border-hairline)' }}>
          {(Object.keys(modules) as (keyof ProfileModules)[]).map((k) => (
            <div
              key={k}
              className="flex items-center justify-between border-b py-2 text-xs"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <span className="font-mono-ui" style={{ color: modules[k] ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                {k}
              </span>
              <CantoSwitch
                checked={modules[k] !== false}
                onChange={(next) => setModules((m) => ({ ...m, [k]: next }))}
                ariaLabel={k}
              />
            </div>
          ))}
        </div>
      </GlassCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard
          title={zh ? '自定义 Web 面板' : 'Custom Web Panels'}
          subtitle={zh ? '远端回环端口经 SSH 动态转发并沙盒内嵌' : 'Remote localhost ports forwarded over SSH'}
          delay={0.05}
        >
          <div className="-mx-2 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {panels.map((p) => (
              <div
                key={p.id}
                className="canto-row flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div>
                  <span className="font-semibold">{p.name}</span>
                  <span className="font-mono-ui ml-2 opacity-55">
                    {p.kind === 'ssh-forward' ? `${p.remoteHost}:${p.remotePort}${p.path}` : p.directUrl}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPanels((prev) => prev.filter((x) => x.id !== p.id))}
                  className="btn-canto-ghost rounded-lg p-1 text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-3 grid gap-2 border-t pt-3 sm:grid-cols-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <input
              value={newPanelName}
              onChange={(e) => setNewPanelName(e.target.value)}
              placeholder={zh ? '面板名称' : 'Panel Name'}
              className="canto-input rounded-xl px-3 py-2 text-xs sm:col-span-2"
            />
            <input
              type="number"
              value={newPanelPort}
              onChange={(e) => setNewPanelPort(Number(e.target.value))}
              className="canto-input font-mono-ui rounded-xl px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={addPanel}
              className="btn-canto-secondary flex items-center justify-center gap-1 rounded-xl px-3 py-2 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--accent-gold)' }}
            >
              <Plus className="h-3.5 w-3.5" /> {zh ? '添加' : 'Add'}
            </button>
          </div>
        </GlassCard>

        <GlassCard
          title={zh ? '自定义时区定时提醒' : 'Timezone-Aware Reminders'}
          subtitle={zh ? '按 IANA 时区触发，同日防重复推送' : 'IANA timezone notices with per-day dedup'}
          delay={0.08}
        >
          <div className="-mx-2 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {reminders.map((r) => (
              <div
                key={r.id}
                className="canto-row flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Bell className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-gold)' }} />
                  <span className="truncate font-semibold">{r.label}</span>
                  <span className="font-mono-ui shrink-0 opacity-60">
                    {r.timeHHMM} ({r.timezone})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReminders((prev) => prev.filter((x) => x.id !== r.id))}
                  className="btn-canto-ghost rounded-lg p-1 text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-3 grid gap-2 border-t pt-3 sm:grid-cols-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <input
              value={newRemLabel}
              onChange={(e) => setNewRemLabel(e.target.value)}
              placeholder={zh ? '提醒标题' : 'Label'}
              className="canto-input rounded-xl px-3 py-2 text-xs"
            />
            <input
              value={newRemTime}
              onChange={(e) => setNewRemTime(e.target.value)}
              placeholder="22:50"
              className="canto-input font-mono-ui rounded-xl px-3 py-2 text-xs"
            />
            <input
              value={newRemTz}
              onChange={(e) => setNewRemTz(e.target.value)}
              placeholder="Asia/Shanghai"
              className="canto-input font-mono-ui rounded-xl px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={addReminder}
              className="btn-canto-secondary flex items-center justify-center gap-1 rounded-xl px-3 py-2 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--accent-gold)' }}
            >
              <Plus className="h-3.5 w-3.5" /> {zh ? '添加' : 'Add'}
            </button>
          </div>
        </GlassCard>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <GlassCard title={zh ? '桌面客户端偏好设置' : 'Desktop Preferences'} delay={0.11}>
          <div className="divide-y text-xs" style={{ borderColor: 'var(--border-hairline)' }}>
            {(
              [
                ['closeToTray', zh ? '点击关闭时最小化到系统托盘（保持隧道在线）' : 'Minimize to system tray on close'],
                ['autoStart', zh ? '开机自动启动 Canto' : 'Launch Canto at OS login'],
                ['notifyServiceDown', zh ? '受管服务异常时弹出桌面通知' : 'Notify when a managed service degrades'],
                ['notifyReminders', zh ? '启用时区定时提醒通知' : 'Enable scheduled timezone reminders'],
                ['notifyHighResource', zh ? 'CPU/内存/磁盘水位过高时预警' : 'Notify on high resource usage'],
                ['soundEffects', zh ? '开启界面轻盈微交互音效（Web Audio 合成）' : 'Enable subtle tactile UI sound effects'],
              ] as [keyof GlobalSettings, string][]
            ).map(([k, label]) => (
              <div
                key={k}
                className="flex items-center justify-between gap-3 py-2.5"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
                <CantoSwitch
                  checked={Boolean(globalSettings[k])}
                  onChange={(next) => {
                    if (k === 'soundEffects' && next) playUiSound('success', true);
                    void onUpdateSettings({ [k]: next });
                  }}
                  ariaLabel={label}
                />
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard title={zh ? '导入配置与生命周期' : 'Import & Lifecycle'} delay={0.14}>
          <textarea
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            rows={5}
            placeholder={zh ? '粘贴任意脱敏 HostProfile JSON 快速导入新主机...' : 'Paste any sanitized HostProfile JSON to import...'}
            className="canto-input font-mono-ui w-full rounded-xl p-3 text-[11px]"
            style={{ background: 'var(--bg-deep)' }}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!importJson.trim()}
              onClick={async () => {
                await onImportProfile(importJson);
                setImportJson('');
              }}
              className="btn-canto-secondary flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" /> {zh ? '导入主机' : 'Import'}
            </button>
            <button
              type="button"
              onClick={() => void onDeleteProfile(profile.id)}
              className="btn-canto-danger flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> {zh ? '删除当前配置' : 'Delete Profile'}
            </button>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
