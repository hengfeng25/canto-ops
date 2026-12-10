import React, { useEffect, useState } from 'react';
import { FileText, Folder, GitCommit as GitCommitIcon } from 'lucide-react';
import type { HostProfile, MemoryCommit, MemoryDiff, MemoryEntry, MemoryFile } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface MemoryPageProps {
  lang: Lang;
  profile: HostProfile;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const MemoryPage: React.FC<MemoryPageProps> = ({ lang, profile, onToast }) => {
  const zh = lang === 'zh-CN';
  const [tab, setTab] = useState<'tree' | 'git'>('tree');
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [childrenMap, setChildrenMap] = useState<Record<string, MemoryEntry[]>>({});
  const [file, setFile] = useState<MemoryFile | null>(null);
  const [commits, setCommits] = useState<MemoryCommit[]>([]);
  const [diff, setDiff] = useState<MemoryDiff | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([getApi().memory.tree(profile.id), getApi().memory.history(profile.id, 30)])
      .then(([root, hist]) => {
        if (!alive) return;
        setEntries(root);
        setCommits(hist);
      })
      .catch((err) => {
        if (alive) onToast('error', zh ? '读取记忆目录失败' : 'Failed to load memory tree', err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [profile.id]);

  const toggleDir = async (dirId: string) => {
    if (childrenMap[dirId]) {
      const copy = { ...childrenMap };
      delete copy[dirId];
      setChildrenMap(copy);
      return;
    }
    const list = await getApi().memory.tree(profile.id, dirId);
    setChildrenMap((prev) => ({ ...prev, [dirId]: list }));
  };

  const openFile = async (fileId: string) => {
    try {
      const f = await getApi().memory.read(profile.id, fileId);
      setFile(f);
    } catch (err) {
      onToast('error', zh ? '读取文件失败' : 'Failed to read file', err instanceof Error ? err.message : String(err));
    }
  };

  const openDiff = async (hash: string) => {
    try {
      const d = await getApi().memory.diff(profile.id, hash);
      setDiff(d);
    } catch (err) {
      onToast('error', zh ? '加载 Diff 失败' : 'Failed to load diff', err instanceof Error ? err.message : String(err));
    }
  };

  const renderEntry = (entry: MemoryEntry, depth = 0) => (
    <div key={entry.id}>
      <button
        type="button"
        onClick={() => (entry.kind === 'directory' ? toggleDir(entry.id) : openFile(entry.id))}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-slate-400/10 cursor-pointer"
        style={{
          paddingLeft: `${10 + depth * 14}px`,
          background: file?.id === entry.id ? 'rgba(226, 164, 88, 0.14)' : undefined,
        }}
      >
        {entry.kind === 'directory' ? (
          <Folder className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-gold)' }} />
        ) : (
          <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" />
        )}
        <span className="truncate">{entry.name}</span>
      </button>
      {childrenMap[entry.id]?.map((child) => renderEntry(child, depth + 1))}
    </div>
  );

  return (
    <div className="space-y-4 pb-8">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('tree')}
          className="rounded-xl border px-4 py-2 text-xs font-semibold cursor-pointer"
          style={{
            borderColor: tab === 'tree' ? 'var(--border-accent)' : 'var(--border-subtle)',
            background: tab === 'tree' ? 'rgba(226, 164, 88, 0.14)' : 'var(--bg-card)',
            color: tab === 'tree' ? 'var(--accent-gold)' : 'var(--text-secondary)',
          }}
        >
          {zh ? '工作区文件树' : 'Workspace Tree'}
        </button>
        <button
          type="button"
          onClick={() => setTab('git')}
          className="rounded-xl border px-4 py-2 text-xs font-semibold cursor-pointer"
          style={{
            borderColor: tab === 'git' ? 'var(--border-accent)' : 'var(--border-subtle)',
            background: tab === 'git' ? 'rgba(226, 164, 88, 0.14)' : 'var(--bg-card)',
            color: tab === 'git' ? 'var(--accent-gold)' : 'var(--text-secondary)',
          }}
        >
          {zh ? 'Git 提交与变更 Diff' : 'Git History & Diffs'}
        </button>
      </div>

      {tab === 'tree' ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <GlassCard title={zh ? '记忆与笔记目录' : 'Memory Tree'}>
            <div className="max-h-[520px] space-y-0.5 overflow-y-auto">
              {entries.map((e) => renderEntry(e))}
              {entries.length === 0 && (
                <div className="py-6 text-center text-xs opacity-55">
                  {zh ? '目录为空' : 'Directory is empty'}
                </div>
              )}
            </div>
          </GlassCard>

          <GlassCard
            className="lg:col-span-2"
            title={file ? file.name : zh ? '文件内容预览' : 'File Preview'}
            subtitle={file?.path}
          >
            <pre
              className="font-mono-ui max-h-[520px] overflow-auto rounded-xl border p-4 text-xs leading-relaxed whitespace-pre-wrap"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)', color: 'var(--text-primary)' }}
            >
              {file ? file.content : zh ? '点击左侧任意文件以只读方式预览。' : 'Select any file on the left to inspect its contents.'}
            </pre>
          </GlassCard>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <GlassCard title={zh ? '近期提交记录' : 'Recent Commits'}>
            <div className="max-h-[520px] space-y-2 overflow-y-auto">
              {commits.map((c) => (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => openDiff(c.hash)}
                  className="w-full rounded-xl border p-2.5 text-left text-xs transition-colors hover:border-[var(--border-accent)] cursor-pointer"
                  style={{
                    borderColor: diff?.commitHash === c.hash ? 'var(--border-accent)' : 'var(--border-subtle)',
                    background: 'var(--bg-input)',
                  }}
                >
                  <div className="flex items-center gap-1.5 font-mono-ui text-[11px]" style={{ color: 'var(--accent-gold)' }}>
                    <GitCommitIcon className="h-3 w-3" />
                    <span>{c.hash.slice(0, 8)}</span>
                  </div>
                  <div className="mt-1 font-medium">{c.summary}</div>
                  <div className="mt-1 text-[10.5px] opacity-55">{c.committedAt}</div>
                </button>
              ))}
            </div>
          </GlassCard>

          <GlassCard
            className="lg:col-span-2"
            title={diff ? `Commit ${diff.commitHash.slice(0, 8)}` : zh ? 'Diff 差异查看器' : 'Commit Diff'}
          >
            <pre
              className="font-mono-ui max-h-[520px] overflow-auto rounded-xl border p-4 text-xs leading-relaxed"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)', color: 'var(--text-secondary)' }}
            >
              {diff
                ? diff.patch.split('\n').map((line, i) => (
                    <div
                      key={i}
                      style={{
                        color: line.startsWith('+')
                          ? 'var(--accent-emerald)'
                          : line.startsWith('-')
                          ? 'var(--accent-coral)'
                          : line.startsWith('@@')
                          ? 'var(--accent-gold)'
                          : undefined,
                      }}
                    >
                      {line}
                    </div>
                  ))
                : zh
                ? '点击左侧任意提交记录查看完整变更补丁。'
                : 'Select a commit on the left to inspect its diff.'}
            </pre>
          </GlassCard>
        </div>
      )}
    </div>
  );
};
