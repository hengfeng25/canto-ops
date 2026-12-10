import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, MessageSquare, Send } from 'lucide-react';
import type { Conversation, HostProfile } from '@shared/types';
import { evaluateGuardrails } from '@shared/guardrails';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface MessagingPageProps {
  lang: Lang;
  profile: HostProfile;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const MessagingPage: React.FC<MessagingPageProps> = ({ lang, profile, onToast }) => {
  const zh = lang === 'zh-CN';
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    getApi()
      .messaging.conversations(profile.id)
      .then((list) => {
        if (!alive) return;
        setConvs(list);
        if (list[0]) setActiveId(list[0].id);
      })
      .catch((err) => {
        if (alive) onToast('error', zh ? '读取会话失败' : 'Failed to load conversations', err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [profile.id]);

  const activeConv = convs.find((c) => c.id === activeId) ?? null;
  const check = useMemo(() => evaluateGuardrails(profile.guardrails, 'messaging', text), [profile.guardrails, text]);

  const handleSend = async () => {
    if (!activeConv || !text.trim()) return;
    if (check.blockedBy.length > 0) {
      onToast('error', zh ? '消息被自定义护栏拦截' : 'Blocked by custom guardrail', check.blockedBy[0].message);
      return;
    }
    setSending(true);
    try {
      const msg = await getApi().messaging.send(profile.id, { conversationId: activeConv.id, text: text.trim() });
      setConvs((prev) =>
        prev.map((c) => (c.id === activeConv.id ? { ...c, messages: [...c.messages, msg], updatedAt: msg.sentAt } : c)),
      );
      setText('');
      onToast('success', zh ? '消息已发出' : 'Message sent');
    } catch (err) {
      onToast('error', zh ? '发送失败' : 'Send failed', err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid gap-4 pb-8 lg:grid-cols-3">
      <GlassCard title={zh ? '消息桥接会话' : 'Bridge Conversations'} subtitle={zh ? '兼容 OneBot / Webhook / 自定义桥接适配器' : 'Works with OneBot, Webhook, or command bridges'}>
        <div className="space-y-1.5">
          {convs.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setActiveId(c.id)}
              className="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs cursor-pointer"
              style={{
                borderColor: c.id === activeId ? 'var(--border-accent)' : 'var(--border-subtle)',
                background: c.id === activeId ? 'rgba(226, 164, 88, 0.13)' : 'var(--bg-input)',
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                <span className="truncate font-semibold">{c.label}</span>
              </div>
              <span className="text-[10px] opacity-55">{c.kind}</span>
            </button>
          ))}
          {convs.length === 0 && (
            <div className="py-6 text-center text-xs opacity-55">
              {zh ? '当前适配器没有活跃会话' : 'No active conversations from bridge'}
            </div>
          )}
        </div>
      </GlassCard>

      <GlassCard
        className="lg:col-span-2 flex flex-col"
        title={activeConv ? activeConv.label : zh ? '选择左侧会话' : 'Select a Conversation'}
      >
        <div
          className="mb-3 flex-1 space-y-2 overflow-y-auto rounded-xl border p-3.5"
          style={{ minHeight: 320, maxHeight: 420, borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)' }}
        >
          {activeConv?.messages.map((m) => (
            <div key={m.id} className={`flex ${m.direction === 'outgoing' ? 'justify-end' : 'justify-start'}`}>
              <div
                className="max-w-[78%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed"
                style={{
                  background: m.direction === 'outgoing' ? 'rgba(226, 164, 88, 0.2)' : 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div>{m.text}</div>
                <div className="mt-1 text-[10px] opacity-50">{m.sentAt}</div>
              </div>
            </div>
          ))}
        </div>

        {check.blockedBy.length > 0 && (
          <div className="mb-2 flex items-center gap-2 rounded-xl bg-rose-500/12 px-3 py-2 text-xs text-rose-400">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{check.blockedBy[0].message}</span>
          </div>
        )}

        <div className="flex gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
            placeholder={zh ? '输入要通过桥接发送的消息（自动经过自定义护栏校验）...' : 'Type a message (checked against custom guardrails)...'}
            className="flex-1 rounded-xl border px-3.5 py-2.5 text-xs outline-none"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
          />
          <button
            type="button"
            disabled={sending || !activeConv || !text.trim() || check.blockedBy.length > 0}
            onClick={handleSend}
            className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{zh ? '发送' : 'Send'}</span>
          </button>
        </div>
      </GlassCard>
    </div>
  );
};
