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
  const [modules, setModules] = useState<ProfileModules>({ ...profile.modules });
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
        title={zh ? '当前主机配置与模块开关' : 'Active Profile & Module Toggles'}
        subtitle={`id: ${profile.id} · preset: ${profile.preset}`}
        rightSlot={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{zh ? '导出脱敏 JSON' : 'Export Sanitized'}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{zh ? '保存配置' : 'Save Profile'}</span>
            </button>
          </div>
        }
      >
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="text-xs opacity-70">{zh ? '主机名称' : 'Profile Name'}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            />
          </div>
          <div>
            <label className="text-xs opacity-70">{zh ? '描述备注' : 'Description'}</label>
            <input
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              className="mt-1 w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            />
          </div>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          {(Object.keys(modules) as (keyof ProfileModules)[]).map((k) => (
            <label
              key={k}
              className="flex items-center justify-between rounded-xl border px-3 py-2 text-xs cursor-pointer"
              style={{
                borderColor: modules[k] ? 'var(--border-accent)' : 'var(--border-subtle)',
                background: 'var(--bg-input)',
              }}
            >
              <span className="font-mono-ui">{k}</span>
              <input
                type="checkbox"
                checked={modules[k]}
                onChange={(e) => setModules((m) => ({ ...m, [k]: e.target.checked }))}
              />
            </label>
          ))}
        </div>
      </GlassCard>

      {/* Custom Web Panels Editor */}
      <GlassCard
        title={zh ? '自定义 Web 面板列表' : 'Custom Web Panels'}
        subtitle={zh ? '支持任意远端回环端口通过 SSH 动态转发并沙盒内嵌' : 'Any remote localhost port forwarded dynamically over SSH'}
      >
        <div className="space-y-2">
          {panels.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-xl border px-3 py-2 text-xs"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
            >
              <div>
                <span className="font-semibold">{p.name}</span>
                <span className="font-mono-ui ml-2 opacity-60">
                  {p.kind === 'ssh-forward' ? `${p.remoteHost}:${p.remotePort}${p.path}` : p.directUrl}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPanels((prev) => prev.filter((x) => x.id !== p.id))}
                className="text-rose-400 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-4">
          <input
            value={newPanelName}
            onChange={(e) => setNewPanelName(e.target.value)}
            placeholder={zh ? '面板名称' : 'Panel Name'}
            className="rounded-xl border px-3 py-2 text-xs outline-none md:col-span-2"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
          />
          <input
            type="number"
            value={newPanelPort}
            onChange={(e) => setNewPanelPort(Number(e.target.value))}
            className="font-mono-ui rounded-xl border px-3 py-2 text-xs outline-none"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
          />
          <button
            type="button"
            onClick={addPanel}
            className="flex items-center justify-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium hover:border-[var(--border-accent)] cursor-pointer"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--accent-gold)' }}
          >
            <Plus className="h-3.5 w-3.5" /> {zh ? '添加' : 'Add'}
          </button>
        </div>
      </GlassCard>

      {/* Optional Timezone-Aware Reminders */}
      <GlassCard
        title={zh ? '自定义时区定时提醒（可选）' : 'Optional Timezone-Aware Reminders'}
        subtitle={
          zh
            ? '例如夜间维护提醒、备份提醒或关机倒计时，默认空白，按需自由配置 IANA 时区。'
            : 'Schedule maintenance, backup, or quiet-hour notices in any IANA timezone (empty by default).'
        }
      >
        <div className="space-y-2">
          {reminders.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between rounded-xl border px-3 py-2 text-xs"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
            >
              <div className="flex items-center gap-2">
                <Bell className="h-3.5 w-3.5" style={{ color: 'var(--accent-gold)' }} />
                <span className="font-semibold">{r.label}</span>
                <span className="font-mono-ui opacity-65">
                  {r.timeHHMM} ({r.timezone})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReminders((prev) => prev.filter((x) => x.id !== r.id))}
                className="text-rose-400 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-4">
          <input
            value={newRemLabel}
            onChange={(e) => setNewRemLabel(e.target.value)}
            placeholder={zh ? '提醒标题' : 'Reminder Label'}
            className="rounded-xl border px-3 py-2 text-xs outline-none"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
          />
          <input
            value={newRemTime}
            onChange={(e) => setNewRemTime(e.target.value)}
            placeholder="22:00"
            className="font-mono-ui rounded-xl border px-3 py-2 text-xs outline-none"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
          />
          <input
            value={newRemTz}
            onChange={(e) => setNewRemTz(e.target.value)}
            placeholder="Asia/Shanghai or UTC"
            className="font-mono-ui rounded-xl border px-3 py-2 text-xs outline-none"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
          />
          <button
            type="button"
            onClick={addReminder}
            className="flex items-center justify-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium hover:border-[var(--border-accent)] cursor-pointer"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--accent-gold)' }}
          >
            <Plus className="h-3.5 w-3.5" /> {zh ? '添加提醒' : 'Add'}
          </button>
        </div>
      </GlassCard>

      {/* Global Desktop Preferences + Import/Danger */}
      <div className="grid gap-4 md:grid-cols-2">
        <GlassCard title={zh ? '桌面客户端偏好设置' : 'Desktop Preferences'}>
          <div className="space-y-2.5 text-xs">
            {(
              [
                ['closeToTray', zh ? '点击关闭时最小化到系统托盘（保持隧道在线）' : 'Minimize to system tray on close'],
                ['autoStart', zh ? '开机自动启动 Canto' : 'Launch Canto at OS login'],
                ['notifyServiceDown', zh ? '受管服务异常时弹出桌面通知' : 'Notify when a managed service degrades'],
                ['notifyReminders', zh ? '启用时区定时提醒通知' : 'Enable scheduled timezone reminders'],
                ['notifyHighResource', zh ? 'CPU/内存/磁盘水位过高时预警' : 'Notify on high CPU/RAM/Disk usage'],
              ] as [keyof GlobalSettings, string][]
            ).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-3 cursor-pointer">
                <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(globalSettings[k])}
                  onChange={(e) => void onUpdateSettings({ [k]: e.target.checked })}
                />
              </label>
            ))}
          </div>
        </GlassCard>

        <GlassCard title={zh ? '导入配置与生命周期操作' : 'Import & Maintenance'}>
          <textarea
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            rows={4}
            placeholder={zh ? '粘贴任意脱敏 HostProfile JSON 快速导入新主机...' : 'Paste any sanitized HostProfile JSON to import...'}
            className="font-mono-ui w-full rounded-xl border p-2.5 text-[11px] outline-none"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)', color: 'var(--text-primary)' }}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!importJson.trim()}
              onClick={async () => {
                await onImportProfile(importJson);
                setImportJson('');
              }}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              <Upload className="h-3.5 w-3.5" /> {zh ? '导入主机' : 'Import'}
            </button>
            <button
              type="button"
              onClick={() => void onDeleteProfile(profile.id)}
              className="flex items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 py-1.5 text-xs font-medium text-rose-400 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> {zh ? '删除当前配置' : 'Delete Profile'}
            </button>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
