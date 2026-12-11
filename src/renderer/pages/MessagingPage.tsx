import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AtSign,
  BookmarkPlus,
  CheckCircle2,
  Hash,
  Image as ImageIcon,
  MessageSquare,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Users,
  X,
} from 'lucide-react';
import type { Conversation, HostExtensions, HostProfile, MediaItem, SendMessageInput } from '@shared/types';
import { evaluateGuardrails } from '@shared/guardrails';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import { CantoSegmented, CantoSwitch } from '@renderer/components/UiPrimitives';
import { FunToolbox } from '@renderer/components/FunToolbox';
import { playUiSound } from '@renderer/lib/sound';
import type { Lang } from '@renderer/lib/i18n';

interface MessagingPageProps {
  lang: Lang;
  profile: HostProfile;
  extensions?: HostExtensions | null;
  initialText?: string | null;
  initialMediaId?: string | null;
  onConsumeInitial?: () => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

const PHRASES_KEY = 'canto:quick-phrases:v1';

function loadQuickPhrases(zh: boolean): string[] {
  try {
    const raw = localStorage.getItem(PHRASES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) return parsed;
    }
  } catch {
    // ignore storage failures
  }
  return zh
    ? ['在呢，刚看到消息', '收到，我这就看一眼', '哈哈哈哈笑死我了', '晚点再细聊呀']
    : ['On it, just saw this', 'Got it, checking right now', 'Haha fair enough', 'Let us catch up shortly'];
}

function makeIdempotencyKey(): string {
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const MessagingPage: React.FC<MessagingPageProps> = ({
  lang,
  profile,
  extensions,
  initialText,
  initialMediaId,
  onConsumeInitial,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [convQuery, setConvQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);

  // Direct custom target mode (send to any ID even if not in recents)
  const [customMode, setCustomMode] = useState(false);
  const [customKind, setCustomKind] = useState<'direct' | 'group'>('direct');
  const [customTargetId, setCustomTargetId] = useState('');

  // Composer modes & fields
  const [sendMode, setSendMode] = useState<'text' | 'media'>('text');
  const [text, setText] = useState('');
  const [cadenceMode, setCadenceMode] = useState(false);
  const [replyTo, setReplyTo] = useState('');
  const [mentionId, setMentionId] = useState('');
  const [proactive, setProactive] = useState(true);
  const [showSparkDrawer, setShowSparkDrawer] = useState(false);

  // Media / Sticker picker state
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [mediaQuery, setMediaQuery] = useState('');
  const [selectedMediaId, setSelectedMediaId] = useState<string>('');

  // Quick phrases (local-only convenience)
  const [phrases, setPhrases] = useState<string[]>(() => loadQuickPhrases(zh));

  // Sending & receipt state
  const [sending, setSending] = useState(false);
  const [cadenceProgress, setCadenceProgress] = useState<{ sent: number; total: number } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<string | null>(null);
  const cancelCadenceRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const caps = extensions?.messaging ?? {
    allowCustomTarget: false,
    supportsMedia: false,
    supportedMediaKinds: [],
    supportsReply: false,
    supportsMention: false,
    supportsProactive: false,
    supportsReceipts: false,
  };

  const loadConversations = async () => {
    setLoadingConvs(true);
    try {
      const list = await getApi().messaging.conversations(profile.id);
      setConvs(list);
      setActiveId((prev) => (prev && list.some((c) => c.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      onToast('error', zh ? '读取会话失败' : 'Failed to load conversations', err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingConvs(false);
    }
  };

  useEffect(() => {
    void loadConversations();
  }, [profile.id]);

  // Apply handoff text or sticker from FunLab / MediaPage
  useEffect(() => {
    if (initialText) {
      setSendMode('text');
      setText(initialText);
      onConsumeInitial?.();
    } else if (initialMediaId) {
      setSendMode('media');
      setSelectedMediaId(initialMediaId);
      onConsumeInitial?.();
    }
  }, [initialText, initialMediaId, onConsumeInitial]);

  // Load media items lazily when host supports media messaging
  useEffect(() => {
    if (!caps.supportsMedia || !profile.modules.media) return;
    let alive = true;
    getApi()
      .media.list(profile.id)
      .then(async (list) => {
        if (!alive) return;
        const images = list.filter((x) => x.kind === 'image');
        setMediaItems(images);
        if (images[0]) setSelectedMediaId((prev) => prev || images[0].id);
        const queue = [...images];
        const worker = async () => {
          while (queue.length > 0 && alive) {
            const item = queue.shift();
            if (!item) break;
            try {
              const t = await getApi().media.thumbnail(profile.id, item.id, item.revision);
              if (alive) setThumbs((prev) => ({ ...prev, [item.id]: t.dataUrl }));
            } catch {
              // ignore individual thumbnail failure
            }
          }
        };
        await Promise.all([worker(), worker()]);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [profile.id, profile.modules.media, caps.supportsMedia]);

  const activeConv = convs.find((c) => c.id === activeId) ?? null;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeConv?.id, activeConv?.messages.length]);

  const effectiveKind: 'direct' | 'group' = customMode ? customKind : activeConv?.kind ?? 'direct';
  const hasTarget = customMode ? Boolean(customTargetId.trim()) : Boolean(activeConv);

  const bubbles = useMemo(() => {
    if (!cadenceMode) return text.trim() ? [text.trim()] : [];
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }, [text, cadenceMode]);

  const guardrailCheck = useMemo(() => {
    if (sendMode === 'media') {
      return { blockedBy: [], approvalsRequired: [] };
    }
    const fullCheck = evaluateGuardrails(profile.guardrails, 'messaging', text);
    if (!cadenceMode || bubbles.length <= 1) return fullCheck;
    const blocked = [...fullCheck.blockedBy];
    const approvals = [...fullCheck.approvalsRequired];
    for (const b of bubbles) {
      const sub = evaluateGuardrails(profile.guardrails, 'messaging', b);
      for (const r of sub.blockedBy) if (!blocked.some((x) => x.ruleId === r.ruleId)) blocked.push(r);
      for (const r of sub.approvalsRequired) if (!approvals.some((x) => x.ruleId === r.ruleId)) approvals.push(r);
    }
    return { blockedBy: blocked, approvalsRequired: approvals };
  }, [profile.guardrails, sendMode, text, cadenceMode, bubbles]);

  const filteredConvs = useMemo(() => {
    const q = convQuery.trim().toLowerCase();
    if (!q) return convs;
    return convs.filter((c) => {
      const lastText = c.messages[c.messages.length - 1]?.text ?? '';
      return c.label.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || lastText.toLowerCase().includes(q);
    });
  }, [convs, convQuery]);

  const filteredMedia = useMemo(() => {
    const q = mediaQuery.trim().toLowerCase();
    if (!q) return mediaItems;
    return mediaItems.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        (m.description?.toLowerCase().includes(q) ?? false),
    );
  }, [mediaItems, mediaQuery]);

  const saveQuickPhrase = () => {
    const trimmed = text.trim();
    if (!trimmed || phrases.includes(trimmed)) return;
    const next = [trimmed, ...phrases].slice(0, 14);
    setPhrases(next);
    try {
      localStorage.setItem(PHRASES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    playUiSound('tick');
    onToast('info', zh ? '已收藏到常用短语' : 'Saved quick phrase');
  };

  const removeQuickPhrase = (phrase: string) => {
    const next = phrases.filter((p) => p !== phrase);
    setPhrases(next);
    try {
      localStorage.setItem(PHRASES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const appendMessageToState = (sent: Awaited<ReturnType<ReturnType<typeof getApi>['messaging']['send']>>) => {
    setConvs((prev) => {
      const exists = prev.some((c) => c.id === sent.conversationId);
      if (exists) {
        return prev.map((c) =>
          c.id === sent.conversationId
            ? { ...c, messages: [...c.messages, sent], updatedAt: sent.sentAt }
            : c,
        );
      }
      return [
        {
          id: sent.conversationId,
          label: customMode
            ? `${customKind === 'group' ? (zh ? '群' : 'Group') : zh ? '私聊' : 'Direct'} ${customTargetId.trim()}`
            : sent.conversationId,
          kind: effectiveKind,
          updatedAt: sent.sentAt,
          messages: [sent],
        },
        ...prev,
      ];
    });
    if (customMode) {
      setActiveId(sent.conversationId);
    }
  };

  const handleSend = async () => {
    if (sending || !hasTarget) return;
    if (sendMode === 'text' && bubbles.length === 0) return;
    if (sendMode === 'media' && !selectedMediaId) return;
    if (guardrailCheck.blockedBy.length > 0) {
      playUiSound('error');
      onToast('error', zh ? '消息被自定义护栏拦截' : 'Blocked by custom guardrail', guardrailCheck.blockedBy[0].message);
      return;
    }

    const baseTarget: Pick<SendMessageInput, 'conversationId' | 'target'> = customMode
      ? { target: { kind: customKind, id: customTargetId.trim() } }
      : { conversationId: activeConv!.id };

    setSending(true);
    setLastReceipt(null);
    cancelCadenceRef.current = false;

    try {
      if (sendMode === 'media') {
        const chosen = mediaItems.find((m) => m.id === selectedMediaId);
        const sent = await getApi().messaging.send(profile.id, {
          ...baseTarget,
          kind: 'media',
          mediaId: selectedMediaId,
          mediaRevision: chosen?.revision,
          idempotencyKey: makeIdempotencyKey(),
        });
        appendMessageToState(sent);
        setLastReceipt(sent.receipt || (sent.remoteMessageId ? `message_id=${sent.remoteMessageId}` : 'accepted'));
        playUiSound('send');
        onToast('success', zh ? '表情包已发送' : 'Media sent', sent.receipt);
        return;
      }

      // Single or Multi-Bubble Natural Cadence send
      const total = bubbles.length;
      if (total > 1) setCadenceProgress({ sent: 0, total });

      const unsent: string[] = [];
      for (let idx = 0; idx < total; idx++) {
        if (cancelCadenceRef.current) {
          unsent.push(...bubbles.slice(idx));
          break;
        }
        const bubble = bubbles[idx];
        const payload: SendMessageInput = {
          ...baseTarget,
          kind: 'text',
          text: bubble,
          idempotencyKey: makeIdempotencyKey(),
        };
        // Apply reply/mention only on first bubble by default
        if (idx === 0) {
          if (caps.supportsReply && replyTo.trim()) payload.replyTo = replyTo.trim();
          if (caps.supportsMention && mentionId.trim()) payload.mentionId = mentionId.trim();
        }
        if (caps.supportsProactive && effectiveKind === 'group') {
          payload.proactive = proactive;
        }
        try {
          const sent = await getApi().messaging.send(profile.id, payload);
          appendMessageToState(sent);
          setLastReceipt(sent.receipt || (sent.remoteMessageId ? `message_id=${sent.remoteMessageId}` : 'accepted'));
          if (total > 1) setCadenceProgress({ sent: idx + 1, total });
          playUiSound('send');
        } catch (err) {
          unsent.push(...bubbles.slice(idx));
          playUiSound('error');
          onToast(
            'error',
            total > 1
              ? zh
                ? `第 ${idx + 1}/${total} 条气泡发送中断`
                : `Stopped at bubble ${idx + 1}/${total}`
              : zh
              ? '发送失败'
              : 'Send failed',
            err instanceof Error ? err.message : String(err),
          );
          break;
        }
        if (idx < total - 1 && !cancelCadenceRef.current) {
          // Subtle human-like pacing delay (650ms ~ 1050ms)
          await new Promise((r) => setTimeout(r, 650 + Math.floor(Math.random() * 400)));
        }
      }

      setText(unsent.join('\n'));
      if (unsent.length === 0) {
        setReplyTo('');
        setMentionId('');
        onToast('success', total > 1 ? (zh ? `已连续发出 ${total} 条气泡` : `Sent ${total} bubbles`) : zh ? '消息已送达' : 'Message accepted');
      }
    } catch (err) {
      playUiSound('error');
      onToast('error', zh ? '发送失败' : 'Send failed', err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
      setCadenceProgress(null);
    }
  };

  return (
    <div className="space-y-4 pb-8">
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left 4-col: Searchable Recent Conversations + Custom Target Switcher */}
        <div className="space-y-4 lg:col-span-4">
          <GlassCard
            title={zh ? '会话列表' : 'Conversations'}
            subtitle={zh ? '最近活跃私聊与群聊（点击切换）' : 'Recent direct & group threads'}
            rightSlot={
              <button
                type="button"
                onClick={() => void loadConversations()}
                disabled={loadingConvs}
                className="btn-canto-ghost rounded-lg p-1.5 cursor-pointer"
                title={zh ? '刷新会话' : 'Refresh conversations'}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingConvs ? 'animate-spin' : ''}`} />
              </button>
            }
          >
            {caps.allowCustomTarget && (
              <div className="mb-3 flex items-center justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--border-hairline)' }}>
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {zh ? '手动指定目标 ID' : 'Custom Target ID'}
                </span>
                <CantoSwitch
                  checked={customMode}
                  onChange={(next) => {
                    playUiSound('tick');
                    setCustomMode(next);
                  }}
                  ariaLabel="Custom target mode"
                />
              </div>
            )}

            {customMode && caps.allowCustomTarget ? (
              <div className="space-y-2.5 pb-1">
                <CantoSegmented<'direct' | 'group'>
                  groupId="msg-custom-kind"
                  value={customKind}
                  onChange={(v) => {
                    playUiSound('tick');
                    setCustomKind(v);
                  }}
                  options={[
                    { value: 'direct', label: zh ? '私聊 (direct)' : 'Direct' },
                    { value: 'group', label: zh ? '群聊 (group)' : 'Group' },
                  ]}
                />
                <input
                  value={customTargetId}
                  onChange={(e) => setCustomTargetId(e.target.value)}
                  placeholder={zh ? '输入目标 QQ 号或群号...' : 'Enter target user or group ID...'}
                  className="canto-input font-mono-ui w-full rounded-xl px-3 py-2 text-xs"
                />
                <p className="text-[11px] opacity-60">
                  {zh
                    ? '免查列表直达发送；发出前仍经过自定义护栏与宿主机强校验。'
                    : 'Direct target send; still enforced by desktop guardrails and host policies.'}
                </p>
              </div>
            ) : (
              <>
                <div className="relative mb-2.5">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 opacity-45" />
                  <input
                    value={convQuery}
                    onChange={(e) => setConvQuery(e.target.value)}
                    placeholder={zh ? '筛选会话或消息内容...' : 'Filter conversations...'}
                    className="canto-input w-full rounded-xl py-2 pr-3 pl-8 text-xs"
                  />
                </div>
                <div className="-mx-1 max-h-[430px] divide-y overflow-y-auto px-1" style={{ borderColor: 'var(--border-hairline)' }}>
                  {filteredConvs.map((c) => {
                    const active = c.id === activeId;
                    const lastMsg = c.messages[c.messages.length - 1];
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          playUiSound('tick');
                          setActiveId(c.id);
                        }}
                        className="canto-row flex w-full flex-col gap-1 rounded-xl px-2.5 py-2.5 text-left text-xs cursor-pointer"
                        style={{
                          borderColor: 'var(--border-hairline)',
                          background: active ? 'rgba(232, 179, 102, 0.13)' : undefined,
                        }}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {c.kind === 'group' ? (
                              <Users className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-gold)' }} />
                            ) : (
                              <MessageSquare className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-periwinkle)' }} />
                            )}
                            <span className="truncate font-semibold" style={{ color: active ? 'var(--accent-gold)' : 'var(--text-primary)' }}>
                              {c.label}
                            </span>
                          </div>
                          <span className="font-mono-ui shrink-0 text-[10px] opacity-50">{c.kind}</span>
                        </div>
                        {lastMsg && (
                          <div className="truncate pl-5 text-[11px] opacity-60">
                            {lastMsg.direction === 'outgoing' ? (zh ? '已发: ' : 'Out: ') : ''}
                            {lastMsg.text}
                          </div>
                        )}
                      </button>
                    );
                  })}
                  {filteredConvs.length === 0 && (
                    <div className="py-8 text-center text-xs opacity-55">
                      {zh ? '当前适配器没有匹配的会话' : 'No matching conversations'}
                    </div>
                  )}
                </div>
              </>
            )}
          </GlassCard>
        </div>

        {/* Right 8-col: History + Rich Direct-Send Composer */}
        <GlassCard
          heroBeam
          className="flex flex-col lg:col-span-8"
          title={
            customMode
              ? `${customKind === 'group' ? (zh ? '群聊直发' : 'Group Target') : zh ? '私聊直发' : 'Direct Target'}${customTargetId ? ` · ${customTargetId}` : ''}`
              : activeConv
              ? activeConv.label
              : zh
              ? '选择左侧会话或开启手动目标'
              : 'Select a Conversation'
          }
          subtitle={
            customMode
              ? zh
                ? '目标直达发送 · 实时护栏 + 宿主机风格校验'
                : 'Direct target send with desktop guardrails and host verification'
              : activeConv
              ? `id: ${activeConv.id} · ${activeConv.messages.length} ${zh ? '条记录' : 'messages'}`
              : undefined
          }
          rightSlot={
            <div className="flex flex-wrap items-center gap-2">
              {caps.supportsMedia && (
                <CantoSegmented<'text' | 'media'>
                  groupId="msg-send-mode"
                  value={sendMode}
                  onChange={(v) => {
                    playUiSound('tick');
                    setSendMode(v);
                  }}
                  options={[
                    { value: 'text', label: zh ? '文本气泡' : 'Text' },
                    { value: 'media', label: zh ? '表情包·图片' : 'Stickers' },
                  ]}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  playUiSound('tick');
                  setShowSparkDrawer((s) => !s);
                }}
                className="btn-canto-secondary inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs cursor-pointer"
                style={{ color: showSparkDrawer ? 'var(--accent-gold)' : undefined }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{zh ? '灵感盒' : 'Spark'}</span>
              </button>
            </div>
          }
        >
          {/* Optional Inline Spark & Play Toolbox Drawer */}
          <AnimatePresence>
            {showSparkDrawer && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mb-3 overflow-hidden"
              >
                <FunToolbox
                  lang={lang}
                  compact
                  onInsertText={(snippet) => {
                    setSendMode('text');
                    setText((prev) => (prev.trim() ? `${prev}\n${snippet}` : snippet));
                    setShowSparkDrawer(false);
                  }}
                  onToast={onToast}
                />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Conversation History Stream */}
          {!customMode && (
            <div
              className="mb-3 flex-1 space-y-2 overflow-y-auto rounded-xl border p-3.5"
              style={{ minHeight: 220, maxHeight: 300, borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)' }}
            >
              {activeConv?.messages.map((m) => (
                <div key={m.id} className={`flex ${m.direction === 'outgoing' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className="group max-w-[82%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed"
                    style={{
                      background: m.direction === 'outgoing' ? 'rgba(232, 179, 102, 0.16)' : 'var(--bg-card)',
                      border: `1px solid ${m.direction === 'outgoing' ? 'var(--border-accent)' : 'var(--border-subtle)'}`,
                    }}
                  >
                    <div className="whitespace-pre-wrap break-words">{m.text}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] opacity-55">
                      <span className="font-mono-ui">{m.sentAt.slice(11, 19)}</span>
                      {m.receipt && (
                        <span className="font-mono-ui text-emerald-400">Accepted · {m.receipt}</span>
                      )}
                      {caps.supportsReply && m.remoteMessageId && (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTo(m.remoteMessageId!);
                            setSendMode('text');
                            playUiSound('tick');
                            onToast('info', zh ? '已填入引用消息 ID' : 'Quoted message ID', m.remoteMessageId);
                          }}
                          className="inline-flex items-center gap-0.5 text-[10px] underline-offset-2 hover:underline cursor-pointer"
                          style={{ color: 'var(--accent-periwinkle)' }}
                        >
                          <Reply className="h-2.5 w-2.5" />
                          <span>#{m.remoteMessageId}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {activeConv && activeConv.messages.length === 0 && (
                <div className="py-12 text-center text-xs opacity-50">
                  {zh ? '该会话暂无最近消息记录，可直接开始发送。' : 'No recent messages yet. Send the first bubble below.'}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          )}

          {/* Composer Area: Text vs Sticker/Media Picker */}
          {sendMode === 'text' ? (
            <div className="space-y-2.5">
              {/* Quick Canned Phrases Strip */}
              <div className="flex flex-wrap items-center gap-1.5">
                {phrases.map((p) => (
                  <span
                    key={p}
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-secondary)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        playUiSound('tick');
                        setText((prev) => (prev.trim() ? `${prev}\n${p}` : p));
                      }}
                      className="max-w-[160px] truncate hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {p}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeQuickPhrase(p)}
                      className="opacity-40 hover:opacity-90 cursor-pointer"
                      aria-label="Remove quick phrase"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
                {text.trim() && (
                  <button
                    type="button"
                    onClick={saveQuickPhrase}
                    className="btn-canto-ghost inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] cursor-pointer"
                    style={{ color: 'var(--accent-gold)' }}
                  >
                    <BookmarkPlus className="h-3 w-3" />
                    <span>{zh ? '存为常用' : 'Save phrase'}</span>
                  </button>
                )}
              </div>

              <textarea
                rows={cadenceMode ? 4 : 3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !cadenceMode) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={
                  cadenceMode
                    ? zh
                      ? '多气泡连发模式：每一行将作为一条独立气泡，以自然语速间隔逐条发出...'
                      : 'Multi-bubble cadence: each line sends sequentially with natural pacing...'
                    : zh
                    ? '输入要发送的消息（Enter 立即发送，Shift+Enter 换行；发送前实时执行护栏预检）...'
                    : 'Type a message (Enter to send, live guardrail preflight)...'
                }
                className="canto-input w-full rounded-xl p-3 text-xs leading-relaxed"
              />

              {/* Cadence + Group Reply / Mention / Proactive Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <CantoSwitch
                    checked={cadenceMode}
                    onChange={(next) => {
                      playUiSound('tick');
                      setCadenceMode(next);
                    }}
                    ariaLabel="Multi-bubble cadence"
                  />
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {zh ? '多气泡自然连发' : 'Multi-bubble cadence'}
                    {cadenceMode && bubbles.length > 0 && (
                      <span className="font-mono-ui ml-1.5" style={{ color: 'var(--accent-gold)' }}>
                        ({bubbles.length} {zh ? '条' : 'bubbles'})
                      </span>
                    )}
                  </span>
                </div>

                {caps.supportsProactive && effectiveKind === 'group' && (
                  <div className="flex items-center gap-2">
                    <CantoSwitch
                      checked={proactive}
                      onChange={(next) => {
                        playUiSound('tick');
                        setProactive(next);
                      }}
                      ariaLabel="Proactive group message"
                    />
                    <span style={{ color: 'var(--text-secondary)' }}>{zh ? '主动发言 (proactive)' : 'Proactive'}</span>
                  </div>
                )}
              </div>

              {(caps.supportsReply || caps.supportsMention) && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {caps.supportsReply && (
                    <div className="relative">
                      <Hash className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 opacity-45" />
                      <input
                        value={replyTo}
                        onChange={(e) => setReplyTo(e.target.value)}
                        placeholder={zh ? '引用 message_id（可选，点上方消息号速填）' : 'Quote message_id (optional)'}
                        className="canto-input font-mono-ui w-full rounded-xl py-2 pr-3 pl-8 text-xs"
                      />
                    </div>
                  )}
                  {caps.supportsMention && (
                    <div className="relative">
                      <AtSign className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 opacity-45" />
                      <input
                        value={mentionId}
                        onChange={(e) => setMentionId(e.target.value)}
                        placeholder={zh ? '@ 提及目标 ID（可选）' : '@ Mention target ID (optional)'}
                        className="canto-input font-mono-ui w-full rounded-xl py-2 pr-3 pl-8 text-xs"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Live Guardrail Shield Preflight Banner */}
              <div
                className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
                style={
                  !text.trim()
                    ? { borderColor: 'var(--border-hairline)', background: 'var(--bg-input)', color: 'var(--text-muted)' }
                    : guardrailCheck.blockedBy.length > 0
                    ? { borderColor: 'rgba(251, 113, 133, 0.42)', background: 'rgba(225, 29, 72, 0.12)', color: 'var(--accent-coral)' }
                    : guardrailCheck.approvalsRequired.length > 0
                    ? { borderColor: 'rgba(245, 158, 11, 0.4)', background: 'rgba(245, 158, 11, 0.11)', color: 'var(--accent-amber)' }
                    : { borderColor: 'rgba(52, 211, 153, 0.32)', background: 'rgba(52, 211, 153, 0.1)', color: 'var(--accent-emerald)' }
                }
              >
                {guardrailCheck.blockedBy.length > 0 ? (
                  <>
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>{guardrailCheck.blockedBy.map((r) => r.message).join(' · ')}</span>
                  </>
                ) : guardrailCheck.approvalsRequired.length > 0 ? (
                  <>
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>
                      {zh ? '发送时需二次确认：' : 'Requires confirmation: '}
                      {guardrailCheck.approvalsRequired.map((r) => r.message).join(' · ')}
                    </span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>
                      {text.trim()
                        ? zh
                          ? '已通过自定义护栏预检，准备发送'
                          : 'Passed all custom guardrails'
                        : zh
                        ? '等待输入（发送前自动执行客户端护栏 + 宿主机桥接校验）'
                        : 'Ready for input (desktop guardrails + host bridge checks active)'}
                    </span>
                  </>
                )}
              </div>
            </div>
          ) : (
            /* Sticker / Media Picker */
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 opacity-45" />
                <input
                  value={mediaQuery}
                  onChange={(e) => setMediaQuery(e.target.value)}
                  placeholder={zh ? '搜索表情包标题 / 标签 / 编号...' : 'Search stickers by title, tag, or ID...'}
                  className="canto-input w-full rounded-xl py-2 pr-3 pl-8 text-xs"
                />
              </div>
              <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4 md:grid-cols-5">
                {filteredMedia.map((m) => {
                  const selected = selectedMediaId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        playUiSound('tick');
                        setSelectedMediaId(m.id);
                      }}
                      className="flex flex-col overflow-hidden rounded-xl border p-1.5 text-left transition-colors cursor-pointer"
                      style={{
                        borderColor: selected ? 'var(--border-accent)' : 'var(--border-subtle)',
                        background: selected ? 'rgba(232, 179, 102, 0.16)' : 'var(--bg-input)',
                      }}
                    >
                      <div className="flex h-16 items-center justify-center rounded-lg bg-black/20 p-1">
                        {thumbs[m.id] ? (
                          <img src={thumbs[m.id]} alt={m.title} className="max-h-full max-w-full rounded object-contain" />
                        ) : (
                          <ImageIcon className="h-5 w-5 opacity-30" />
                        )}
                      </div>
                      <div className="mt-1 truncate text-[11px] font-medium">{m.title}</div>
                      <div className="font-mono-ui text-[9.5px] opacity-55">#{m.id}</div>
                    </button>
                  );
                })}
              </div>
              {filteredMedia.length === 0 && (
                <div className="py-6 text-center text-xs opacity-55">
                  {zh ? '没有可用的表情包或图片素材' : 'No image assets available in Media Library'}
                </div>
              )}
            </div>
          )}

          {/* Footer: Delivery Receipt + Cancel/Send */}
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center gap-2 text-xs">
              {lastReceipt && (
                <span className="inline-flex items-center gap-1.5 font-mono-ui text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Accepted · {lastReceipt}</span>
                </span>
              )}
              {cadenceProgress && (
                <span className="font-mono-ui text-xs" style={{ color: 'var(--accent-gold)' }}>
                  {zh
                    ? `连发进度 ${cadenceProgress.sent}/${cadenceProgress.total}`
                    : `Sending ${cadenceProgress.sent}/${cadenceProgress.total}`}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {cadenceProgress && (
                <button
                  type="button"
                  onClick={() => {
                    cancelCadenceRef.current = true;
                  }}
                  className="btn-canto-danger inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-medium cursor-pointer"
                >
                  <Square className="h-3 w-3" />
                  <span>{zh ? '停止连发' : 'Stop'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={
                  sending ||
                  !hasTarget ||
                  (sendMode === 'text' ? bubbles.length === 0 || guardrailCheck.blockedBy.length > 0 : !selectedMediaId)
                }
                onClick={() => void handleSend()}
                className="btn-canto-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                {sendMode === 'media' ? <Plus className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
                <span>
                  {sending
                    ? zh
                      ? '发送中...'
                      : 'Sending...'
                    : sendMode === 'media'
                    ? zh
                      ? '发送选中表情包'
                      : 'Send Selected Media'
                    : cadenceMode && bubbles.length > 1
                    ? zh
                      ? `连发 ${bubbles.length} 条气泡`
                      : `Send ${bubbles.length} Bubbles`
                    : zh
                    ? '立即发送'
                    : 'Send Now'}
                </span>
              </button>
            </div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
