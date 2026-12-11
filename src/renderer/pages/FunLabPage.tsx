import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Copy,
  Flame,
  HeartPulse,
  Loader2,
  MessageSquarePlus,
  Mic,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Tv,
  Zap,
} from 'lucide-react';
import type { HostProfile, ShortcutParams, ShortcutPrepared, ShortcutRun, ShortcutSpec } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import { CantoSwitch, StatusPill } from '@renderer/components/UiPrimitives';
import { FunToolbox } from '@renderer/components/FunToolbox';
import { playUiSound } from '@renderer/lib/sound';
import type { Lang } from '@renderer/lib/i18n';

interface FunLabPageProps {
  lang: Lang;
  profile: HostProfile;
  onSendToMessaging?: (text: string) => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

function resolveShortcutIcon(key?: string): React.ComponentType<{ className?: string; style?: React.CSSProperties }> {
  switch ((key || '').toLowerCase()) {
    case 'mic':
    case 'voice':
      return Mic;
    case 'heart':
    case 'health':
      return HeartPulse;
    case 'activity':
    case 'vitals':
      return Activity;
    case 'tv':
    case 'video':
      return Tv;
    case 'radio':
    case 'broadcast':
      return Radio;
    case 'flame':
    case 'poke':
      return Flame;
    case 'spark':
    case 'sparkles':
      return Sparkles;
    case 'terminal':
      return Terminal;
    default:
      return Zap;
  }
}

export const FunLabPage: React.FC<FunLabPageProps> = ({ lang, profile, onSendToMessaging, onToast }) => {
  const zh = lang === 'zh-CN';
  const [shortcuts, setShortcuts] = useState<ShortcutSpec[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, ShortcutParams>>({});
  const [prepared, setPrepared] = useState<ShortcutPrepared | null>(null);
  const [running, setRunning] = useState(false);
  const [activeRun, setActiveRun] = useState<ShortcutRun | null>(null);

  const loadShortcuts = async () => {
    if (!profile.ops.enabled) {
      setShortcuts([]);
      return;
    }
    setLoading(true);
    try {
      const list = await getApi().shortcuts.list(profile.id);
      setShortcuts(list);
      setSelectedId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null));
    } catch {
      setShortcuts([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPrepared(null);
    setActiveRun(null);
    void loadShortcuts();
  }, [profile.id]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const s of shortcuts) if (s.category) set.add(s.category);
    return ['all', ...Array.from(set)];
  }, [shortcuts]);

  const filtered = useMemo(
    () => (category === 'all' ? shortcuts : shortcuts.filter((s) => s.category === category)),
    [shortcuts, category],
  );

  const selected = shortcuts.find((s) => s.id === selectedId) ?? null;

  const currentParams: ShortcutParams = useMemo(() => {
    if (!selected) return {};
    const saved = paramValues[selected.id] ?? {};
    const merged: ShortcutParams = {};
    for (const p of selected.params ?? []) {
      merged[p.id] = saved[p.id] ?? (p.type === 'boolean' ? false : '');
    }
    return merged;
  }, [selected, paramValues]);

  const setField = (shortcutId: string, paramId: string, val: string | boolean) => {
    setParamValues((prev) => ({
      ...prev,
      [shortcutId]: { ...(prev[shortcutId] ?? {}), [paramId]: val },
    }));
  };

  const pollRun = async (run: ShortcutRun) => {
    setActiveRun(run);
    let current = run;
    for (let i = 0; i < 65; i++) {
      if (current.status === 'succeeded' || current.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 700));
      current = await getApi().shortcuts.getRun(profile.id, current.id);
      setActiveRun(current);
    }
    if (current.status === 'succeeded') {
      playUiSound('success');
      onToast('success', zh ? '指令执行完成' : 'Shortcut completed', selected?.name);
    } else if (current.status === 'failed') {
      playUiSound('error');
      onToast('error', zh ? '指令执行失败' : 'Shortcut failed', current.error?.message);
    }
    void loadShortcuts();
  };

  const handleTrigger = async () => {
    if (!selected || running) return;
    // Check required params
    for (const p of selected.params ?? []) {
      if (p.required && p.type === 'string' && !String(currentParams[p.id] ?? '').trim()) {
        onToast('warning', zh ? `请填写必填参数：${p.label}` : `Missing required field: ${p.label}`);
        return;
      }
    }
    setRunning(true);
    setPrepared(null);
    try {
      if (selected.requiresApproval) {
        const prep = await getApi().shortcuts.prepare(profile.id, selected.id, { params: currentParams });
        setPrepared(prep);
        playUiSound('tick');
        setRunning(false);
        return;
      }
      playUiSound('send');
      const run = await getApi().shortcuts.run(profile.id, selected.id, { params: currentParams });
      await pollRun(run);
    } catch (err) {
      playUiSound('error');
      onToast('error', zh ? '触发指令失败' : 'Shortcut failed', err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleConfirmPrepared = async () => {
    if (!selected || !prepared || running) return;
    setRunning(true);
    try {
      playUiSound('send');
      const run = await getApi().shortcuts.run(profile.id, selected.id, {
        params: currentParams,
        runId: prepared.runId,
        ackNonce: prepared.ackNonce,
      });
      setPrepared(null);
      await pollRun(run);
    } catch (err) {
      playUiSound('error');
      onToast('error', zh ? '确认执行失败' : 'Approval run failed', err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const copyOutput = () => {
    if (!activeRun || activeRun.status !== 'succeeded') return;
    playUiSound('tick');
    void navigator.clipboard?.writeText(activeRun.output.value);
    onToast('success', zh ? '已复制执行输出' : 'Output copied');
  };

  return (
    <div className="space-y-4 pb-8">
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left 8-col: Host Action Deck (Allowlisted Parameterized Shortcuts) */}
        <div className="space-y-4 lg:col-span-8">
          <GlassCard
            heroBeam
            title={zh ? '宿主机趣味指令台 (Action Deck)' : 'Host Action Deck'}
            subtitle={
              zh
                ? '受 /etc/canto-ops/config.yaml 白名单管控的参数化快捷指令（零 Shell 注入 · 独立审批与冷却）'
                : 'Host-allowlisted parameterized commands from config.yaml (zero shell interpolation)'
            }
            rightSlot={
              <button
                type="button"
                onClick={() => void loadShortcuts()}
                disabled={loading}
                className="btn-canto-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>{zh ? '刷新列表' : 'Refresh'}</span>
              </button>
            }
          >
            {categories.length > 1 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {categories.map((cat) => {
                  const active = cat === category;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        playUiSound('tick');
                        setCategory(cat);
                      }}
                      className="rounded-full border px-3 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--border-accent)' : 'var(--border-subtle)',
                        background: active ? 'rgba(232, 179, 102, 0.14)' : 'var(--bg-input)',
                        color: active ? 'var(--accent-gold)' : 'var(--text-secondary)',
                      }}
                    >
                      {cat === 'all' ? (zh ? '全部指令' : 'All') : cat}
                    </button>
                  );
                })}
              </div>
            )}

            {filtered.length > 0 ? (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {filtered.map((sc) => {
                  const Icon = resolveShortcutIcon(sc.icon);
                  const isSel = sc.id === selectedId;
                  const cooling = Boolean(sc.cooldownUntil && new Date(sc.cooldownUntil).getTime() > Date.now());
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => {
                        playUiSound('tick');
                        setSelectedId(sc.id);
                        setPrepared(null);
                      }}
                      className="canto-row flex items-start gap-3 rounded-xl border p-3 text-left transition-colors cursor-pointer"
                      style={{
                        borderColor: isSel ? 'var(--border-accent)' : 'var(--border-subtle)',
                        background: isSel ? 'rgba(232, 179, 102, 0.12)' : 'var(--bg-input)',
                      }}
                    >
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                        style={{
                          borderColor: isSel ? 'var(--border-accent)' : 'var(--border-hairline)',
                          background: 'var(--bg-card)',
                          color: isSel ? 'var(--accent-gold)' : 'var(--accent-periwinkle)',
                        }}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {sc.name}
                          </span>
                          {sc.requiresApproval && (
                            <span
                              className="shrink-0 rounded-md px-1.5 py-0.5 text-[9.5px] font-medium"
                              style={{ background: 'rgba(245, 158, 11, 0.14)', color: 'var(--accent-amber)' }}
                            >
                              {zh ? '需确认' : 'Approval'}
                            </span>
                          )}
                        </div>
                        {sc.description && (
                          <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {sc.description}
                          </p>
                        )}
                        <div className="mt-1.5 flex items-center gap-2 font-mono-ui text-[10px] opacity-55">
                          {sc.category && <span>{sc.category}</span>}
                          {sc.cooldownSeconds > 0 && <span>CD {sc.cooldownSeconds}s</span>}
                          {cooling && <span className="text-amber-400">{zh ? '冷却中' : 'Cooling'}</span>}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="py-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                {zh
                  ? '当前宿主机尚未在 /etc/canto-ops/config.yaml 中配置 shortcuts 指令；你可以直接使用右侧的灵感与趣味工具盒。'
                  : 'No host shortcuts declared in /etc/canto-ops/config.yaml yet. You can still use the Spark & Play Toolbox on the right.'}
              </div>
            )}
          </GlassCard>

          {/* Active Shortcut Runner + Structured Output Console */}
          {selected && (
            <GlassCard
              title={selected.name}
              subtitle={selected.description || `id: ${selected.id}`}
              rightSlot={
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void handleTrigger()}
                  className="btn-canto-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold disabled:opacity-45 cursor-pointer"
                >
                  {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  <span>
                    {running
                      ? zh
                        ? '执行中...'
                        : 'Running...'
                      : selected.requiresApproval
                      ? zh
                        ? '预检并确认执行'
                        : 'Prepare & Review'
                      : zh
                      ? '立即运行'
                      : 'Run Now'}
                  </span>
                </button>
              }
            >
              {(selected.params?.length ?? 0) > 0 && (
                <div className="mb-4 grid gap-3 sm:grid-cols-2">
                  {selected.params!.map((p) => (
                    <div key={p.id} className={p.type === 'string' && selected.params!.length === 1 ? 'sm:col-span-2' : ''}>
                      <label className="mb-1.5 flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
                        <span>
                          {p.label}
                          {p.required && <span className="ml-1 text-rose-400">*</span>}
                        </span>
                        <span className="font-mono-ui text-[10px] opacity-50">{p.id}</span>
                      </label>
                      {p.type === 'boolean' ? (
                        <div
                          className="flex items-center justify-between rounded-xl border px-3 py-2"
                          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
                        >
                          <span className="text-xs opacity-75">{Boolean(currentParams[p.id]) ? 'true' : 'false'}</span>
                          <CantoSwitch
                            checked={Boolean(currentParams[p.id])}
                            onChange={(next) => setField(selected.id, p.id, next)}
                            ariaLabel={p.label}
                          />
                        </div>
                      ) : (
                        <input
                          value={String(currentParams[p.id] ?? '')}
                          onChange={(e) => setField(selected.id, p.id, e.target.value)}
                          placeholder={p.label}
                          className="canto-input w-full rounded-xl px-3 py-2 text-xs"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Approval Confirmation Banner */}
              {prepared && prepared.shortcutId === selected.id && (
                <div
                  className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-xs"
                  style={{ borderColor: 'rgba(245, 158, 11, 0.42)', background: 'rgba(245, 158, 11, 0.1)' }}
                >
                  <div className="flex items-center gap-2 text-amber-300">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>
                      {zh
                        ? `已通过一次性确认签名（${prepared.expiresAt.slice(11, 19)} 前有效），请确认执行「${selected.name}」。`
                        : `Confirmation token ready (valid until ${prepared.expiresAt.slice(11, 19)}). Confirm execution of "${selected.name}".`}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setPrepared(null)}
                      className="btn-canto-ghost rounded-lg px-3 py-1.5 text-xs cursor-pointer"
                    >
                      {zh ? '取消' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => void handleConfirmPrepared()}
                      className="btn-canto-primary rounded-lg px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      {zh ? '确认并执行' : 'Confirm Run'}
                    </button>
                  </div>
                </div>
              )}

              {/* Run Output Panel */}
              {activeRun && (
                <div
                  className="rounded-xl border p-3.5"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)' }}
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <StatusPill
                        state={
                          activeRun.status === 'succeeded'
                            ? 'ok'
                            : activeRun.status === 'failed'
                            ? 'error'
                            : 'connecting'
                        }
                        label={activeRun.status}
                      />
                      <span className="font-mono-ui text-[10.5px] opacity-55">
                        <Clock className="mr-1 inline h-3 w-3" />
                        {activeRun.updatedAt.slice(11, 19)}
                      </span>
                    </div>
                    {activeRun.status === 'succeeded' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={copyOutput}
                          className="btn-canto-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] cursor-pointer"
                        >
                          <Copy className="h-3 w-3" />
                          <span>{zh ? '复制输出' : 'Copy'}</span>
                        </button>
                        {onSendToMessaging && (
                          <button
                            type="button"
                            onClick={() => onSendToMessaging(activeRun.output.value.slice(0, 180))}
                            className="btn-canto-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] cursor-pointer"
                            style={{ color: 'var(--accent-gold)' }}
                          >
                            <MessageSquarePlus className="h-3 w-3" />
                            <span>{zh ? '带去消息页' : 'To Messaging'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {activeRun.status === 'succeeded' ? (
                    <pre className="font-mono-ui max-h-72 overflow-auto whitespace-pre-wrap break-words text-[11.5px] leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                      {activeRun.output.value}
                    </pre>
                  ) : activeRun.status === 'failed' ? (
                    <div className="text-xs text-rose-400">
                      {activeRun.error.code}: {activeRun.error.message}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 py-3 text-xs opacity-70">
                      <Loader2 className="h-4 w-4 animate-spin" style={{ color: 'var(--accent-gold)' }} />
                      <span>{zh ? '宿主机正在安全沙盒中执行指令...' : 'Executing allowlisted shortcut on host...'}</span>
                    </div>
                  )}
                </div>
              )}

              {!activeRun && !prepared && (
                <div className="flex items-center gap-2 text-xs opacity-55">
                  <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--accent-emerald)' }} />
                  <span>
                    {zh
                      ? '就绪。参数以纯 JSON 通过 stdin 传递，绝不经过 Shell 拼接。'
                      : 'Ready. Parameters pass strictly via JSON stdin with fixed argv.'}
                  </span>
                </div>
              )}
            </GlassCard>
          )}
        </div>

        {/* Right 4-col: Client-Side Spark & Play Toolbox */}
        <div className="lg:col-span-4">
          <FunToolbox
            lang={lang}
            onInsertText={
              onSendToMessaging
                ? (txt) => {
                    onSendToMessaging(txt);
                  }
                : undefined
            }
            onToast={onToast}
          />
        </div>
      </div>
    </div>
  );
};
