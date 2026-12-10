import React, { useEffect, useState } from 'react';
import { Archive, Download, FolderOpen, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import type { BackupProgress, BackupSummary, HostProfile, PreparedAction } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface BackupsPageProps {
  lang: Lang;
  profile: HostProfile;
  onRequestApproval: (prepared: PreparedAction) => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const BackupsPage: React.FC<BackupsPageProps> = ({
  lang,
  profile,
  onRequestApproval,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [creating, setCreating] = useState(false);

  const load = async () => {
    try {
      const list = await getApi().backups.list(profile.id);
      setBackups(list);
    } catch (err) {
      onToast('error', zh ? '读取备份列表失败' : 'Failed to list backups', err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
    return getApi().backups.onProgress((p) => {
      if (p.profileId === profile.id) setProgress(p);
    });
  }, [profile.id]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const prepared = await getApi().backups.create(profile.id);
      onRequestApproval(prepared);
    } catch (err) {
      onToast('error', zh ? '无法创建备份' : 'Backup prepare failed', err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleDownload = async (id: string) => {
    try {
      const res = await getApi().backups.download(profile.id, id);
      setProgress(null);
      onToast('success', zh ? '备份已校验 SHA-256 并下载到本地' : 'SHA-256 verified backup downloaded', res.path);
    } catch (err) {
      setProgress(null);
      onToast('error', zh ? '下载失败' : 'Download failed', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-4 pb-8">
      <GlassCard
        title={zh ? '宿主机快照备份与本地校验' : 'Host Backups & SHA-256 Verification'}
        subtitle={
          zh
            ? '宿主机可配置任意备份目录与打包命令；下载到本地时自动进行流式 SHA-256 完整性校验。'
            : 'Configurable archive directories and scripts with streaming SHA-256 verification on download.'
        }
        rightSlot={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void getApi().backups.openFolder()}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{zh ? '打开本地目录' : 'Open Folder'}</span>
            </button>
            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{zh ? '创建新备份' : 'Create Snapshot'}</span>
            </button>
          </div>
        }
      >
        {progress && (
          <div className="mb-3 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--border-accent)', background: 'var(--bg-input)' }}>
            <div className="flex justify-between">
              <span>{zh ? `正在下载并校验 ${progress.backupId}...` : `Downloading & verifying ${progress.backupId}...`}</span>
              <span className="font-mono-ui">
                {progress.totalBytes
                  ? `${Math.round((progress.receivedBytes / progress.totalBytes) * 100)}%`
                  : `${(progress.receivedBytes / 1024).toFixed(0)} KB`}
              </span>
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          {backups.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 text-xs"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Archive className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-gold)' }} />
                <div className="min-w-0">
                  <div className="font-mono-ui font-semibold truncate">{b.filename}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] opacity-60">
                    <span>{b.createdAt}</span>
                    <span>·</span>
                    <span>{(b.sizeBytes / 1024 / 1024).toFixed(2)} MB</span>
                    {b.sha256 && (
                      <span className="font-mono-ui flex items-center gap-1 text-emerald-400">
                        <ShieldCheck className="h-3 w-3" /> {b.sha256.slice(0, 12)}…
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDownload(b.id)}
                className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium hover:border-[var(--border-accent)] cursor-pointer"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <Download className="h-3.5 w-3.5" />
                <span>{zh ? '下载到本地' : 'Download'}</span>
              </button>
            </div>
          ))}
          {backups.length === 0 && (
            <div className="py-8 text-center text-xs opacity-60">
              {zh ? '暂无备份归档，点击右上角即可创建首份快照。' : 'No backups yet. Click Create Snapshot to generate one.'}
            </div>
          )}
        </div>
      </GlassCard>
    </div>
  );
};
