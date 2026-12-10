import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Search, Trash2 } from 'lucide-react';
import type { Capabilities, HostProfile, LogEntry } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface LogsPageProps {
  lang: Lang;
  profile: HostProfile;
  capabilities: Capabilities | null;
}

export const LogsPage: React.FC<LogsPageProps> = ({ lang, profile, capabilities }) => {
  const zh = lang === 'zh-CN';
  const availableSources = capabilities?.logSources ?? [];
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    setSelectedSources(availableSources.map((s) => s.id));
  }, [profile.id, capabilities?.logSources.length]);

  useEffect(() => {
    setEntries([]);
    if (selectedSources.length === 0 && availableSources.length > 0) return;
    const unsub = getApi().logs.subscribe(profile.id, selectedSources, (entry) => {
      if (pausedRef.current) return;
      setEntries((prev) => [...prev.slice(-450), entry]);
    });
    return () => unsub();
  }, [profile.id, selectedSources.join(',')]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.message.toLowerCase().includes(q) ||
        e.sourceId.toLowerCase().includes(q) ||
        e.level.toLowerCase().includes(q),
    );
  }, [entries, query]);

  const toggleSource = (id: string) => {
    setSelectedSources((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-4 pb-8">
      <GlassCard
        title={zh ? '多源实时日志流 (SSE)' : 'Multi-Source Live Log Stream (SSE)'}
        subtitle={zh ? '日志源完全由宿主机 config.yaml 声明，不硬编码特定服务名' : 'Log sources are advertised dynamically by the host daemon'}
        rightSlot={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            >
              {paused ? <Play className="h-3.5 w-3.5 text-emerald-400" /> : <Pause className="h-3.5 w-3.5 text-amber-400" />}
              <span>{paused ? (zh ? '恢复滚动' : 'Resume') : zh ? '暂停' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => setEntries([])}
              className="flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs hover:border-rose-400/50 cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{zh ? '清空' : 'Clear'}</span>
            </button>
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {availableSources.map((src) => {
              const active = selectedSources.includes(src.id);
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => toggleSource(src.id)}
                  className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                  style={{
                    borderColor: active ? 'var(--border-accent)' : 'var(--border-subtle)',
                    background: active ? 'rgba(226, 164, 88, 0.16)' : 'var(--bg-input)',
                    color: active ? 'var(--accent-gold)' : 'var(--text-muted)',
                  }}
                >
                  {src.label} <span className="opacity-55">({src.provider})</span>
                </button>
              );
            })}
          </div>

          <div
            className="flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
          >
            <Search className="h-3.5 w-3.5 opacity-55" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={zh ? '过滤关键词 / 级别...' : 'Filter logs...'}
              className="w-44 bg-transparent text-xs outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
        </div>

        <div
          className="font-mono-ui h-[470px] overflow-y-auto rounded-xl border p-3 text-[11.5px] leading-relaxed"
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)' }}
        >
          {filtered.map((entry) => (
            <div key={entry.id} className="flex gap-2.5 py-0.5 hover:bg-white/5">
              <span className="shrink-0 opacity-45">{entry.timestamp.slice(11, 19)}</span>
              <span className="shrink-0 rounded bg-slate-500/15 px-1.5 text-[10.5px]" style={{ color: 'var(--accent-periwinkle)' }}>
                {entry.sourceId}
              </span>
              <span
                className="shrink-0 uppercase text-[10.5px] font-semibold"
                style={{
                  color:
                    entry.level === 'error'
                      ? 'var(--accent-coral)'
                      : entry.level === 'warn'
                      ? 'var(--accent-amber)'
                      : 'var(--accent-emerald)',
                }}
              >
                {entry.level}
              </span>
              <span className="break-all" style={{ color: 'var(--text-primary)' }}>
                {entry.message}
              </span>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="py-12 text-center opacity-50">
              {zh ? '等待宿主机实时日志推送...' : 'Waiting for live log events...'}
            </div>
          )}
        </div>
      </GlassCard>
    </div>
  );
};
