import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Lock, Plus, Save, Shield, Trash2 } from 'lucide-react';
import type { DocumentRecord, DocumentSummary, GuardrailRule, HostProfile } from '@shared/types';
import { evaluateGuardrails } from '@shared/guardrails';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface DocumentsPageProps {
  lang: Lang;
  profile: HostProfile;
  onUpdateProfile: (patch: { guardrails: GuardrailRule[] }) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const DocumentsPage: React.FC<DocumentsPageProps> = ({
  lang,
  profile,
  onUpdateProfile,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [activeDoc, setActiveDoc] = useState<DocumentRecord | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  // Quick custom guardrail creator
  const [ruleName, setRuleName] = useState('');
  const [ruleKind, setRuleKind] = useState<GuardrailRule['kind']>('forbidden-substring');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleMaxLen, setRuleMaxLen] = useState(2000);

  useEffect(() => {
    let alive = true;
    getApi()
      .documents.list(profile.id)
      .then((list) => {
        if (!alive) return;
        setDocs(list);
        if (list[0]) {
          return getApi().documents.get(profile.id, list[0].id);
        }
        return null;
      })
      .then((rec) => {
        if (!alive || !rec) return;
        setActiveDoc(rec);
        setDraft(rec.content);
      })
      .catch((err) => {
        if (alive) onToast('error', zh ? '加载文档列表失败' : 'Failed to load documents', err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [profile.id]);

  const selectDoc = async (id: string) => {
    try {
      const rec = await getApi().documents.get(profile.id, id);
      setActiveDoc(rec);
      setDraft(rec.content);
    } catch (err) {
      onToast('error', zh ? '读取文档失败' : 'Failed to read document', err instanceof Error ? err.message : String(err));
    }
  };

  const evalResult = useMemo(
    () => evaluateGuardrails(profile.guardrails, 'documents', draft),
    [profile.guardrails, draft],
  );

  const handleSave = async () => {
    if (!activeDoc || !activeDoc.writable) return;
    if (evalResult.blockedBy.length > 0) {
      onToast('error', zh ? '被自定义护栏拦截' : 'Blocked by custom guardrail', evalResult.blockedBy[0].message);
      return;
    }
    setSaving(true);
    try {
      const updated = await getApi().documents.save(profile.id, activeDoc.id, activeDoc.revision, draft);
      setActiveDoc(updated);
      setDraft(updated.content);
      onToast('success', zh ? '文档已保存' : 'Document saved', updated.title);
    } catch (err) {
      onToast('error', zh ? '保存失败' : 'Save failed', err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const addGuardrail = async () => {
    if (!ruleName.trim()) return;
    const base = {
      id: `rule-${Date.now().toString(36)}`,
      name: ruleName.trim(),
      enabled: true,
      scope: 'all' as const,
      message: zh ? `触发自定义规则：${ruleName.trim()}` : `Matched rule: ${ruleName.trim()}`,
    };
    const nextRule: GuardrailRule =
      ruleKind === 'max-length'
        ? { ...base, kind: 'max-length', maxLength: Math.max(1, Number(ruleMaxLen) || 500) }
        : ruleKind === 'require-approval'
        ? rulePattern.trim()
          ? { ...base, kind: 'require-approval', pattern: rulePattern.trim() }
          : { ...base, kind: 'require-approval' }
        : { ...base, kind: ruleKind, pattern: rulePattern.trim() || 'FORBIDDEN_TOKEN' };
    await onUpdateProfile({ guardrails: [...profile.guardrails, nextRule] });
    setRuleName('');
    setRulePattern('');
  };

  const removeGuardrail = async (id: string) => {
    await onUpdateProfile({ guardrails: profile.guardrails.filter((g) => g.id !== id) });
  };

  return (
    <div className="grid gap-4 pb-8 lg:grid-cols-3">
      {/* Left: Document List + Custom Guardrails */}
      <div className="space-y-4">
        <GlassCard
          title={zh ? '宿主机工作区文档' : 'Workspace Documents'}
          subtitle={zh ? '在宿主机 config.yaml 中自由配置任意文件路径' : 'Any allowlisted file paths from host config.yaml'}
        >
          <div className="space-y-1.5">
            {docs.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => selectDoc(d.id)}
                className="flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs transition-colors cursor-pointer"
                style={{
                  borderColor: activeDoc?.id === d.id ? 'var(--border-accent)' : 'var(--border-subtle)',
                  background: activeDoc?.id === d.id ? 'rgba(226, 164, 88, 0.12)' : 'var(--bg-input)',
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" />
                  <span className="truncate font-medium">{d.title}</span>
                </div>
                {!d.writable && <Lock className="h-3 w-3 opacity-50" />}
              </button>
            ))}
            {docs.length === 0 && (
              <div className="py-5 text-center text-xs opacity-55">
                {zh ? '当前主机未配置可浏览文档' : 'No documents declared on this host'}
              </div>
            )}
          </div>
        </GlassCard>

        <GlassCard
          title={zh ? '自定义护栏规则 (用户自定)' : 'Custom Guardrails'}
          subtitle={zh ? '开源版不内置任何硬编码违禁词，按你的需求自由添加拦截或确认规则' : 'Zero hardcoded filters — define your own substring, regex, or length rules'}
        >
          <div className="space-y-2">
            {profile.guardrails.map((g) => (
              <div
                key={g.id}
                className="flex items-center justify-between rounded-xl border px-2.5 py-2 text-[11px]"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
              >
                <div className="min-w-0">
                  <div className="font-semibold truncate">{g.name}</div>
                  <div className="font-mono-ui opacity-60 truncate">
                    {g.kind}
                    {'pattern' in g && g.pattern ? `: ${g.pattern}` : ''}
                    {'maxLength' in g && g.maxLength ? `: ≤${g.maxLength}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeGuardrail(g.id)}
                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {profile.guardrails.length === 0 && (
              <div className="py-2 text-center text-[11px] opacity-55">
                {zh ? '暂未添加自定义护栏规则' : 'No custom guardrails yet'}
              </div>
            )}
          </div>

          <div className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <input
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder={zh ? '规则名称，如：禁止提交私钥' : 'Rule name, e.g. Block API Keys'}
              className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            />
            <select
              value={ruleKind}
              onChange={(e) => setRuleKind(e.target.value as GuardrailRule['kind'])}
              className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
            >
              <option value="forbidden-substring">{zh ? '禁止包含关键词 (substring)' : 'Forbidden Substring'}</option>
              <option value="regex-block">{zh ? '正则拦截 (regex)' : 'Regex Block'}</option>
              <option value="max-length">{zh ? '最大字数限制 (max-length)' : 'Max Length'}</option>
              <option value="require-approval">{zh ? '触发前提醒确认 (approval)' : 'Require Approval'}</option>
            </select>
            {ruleKind === 'max-length' ? (
              <input
                type="number"
                value={ruleMaxLen}
                onChange={(e) => setRuleMaxLen(Number(e.target.value))}
                className="font-mono-ui w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
            ) : (
              <input
                value={rulePattern}
                onChange={(e) => setRulePattern(e.target.value)}
                placeholder={ruleKind === 'regex-block' ? 'sk-[A-Za-z0-9]{20,}' : 'SECRET_TOKEN'}
                className="font-mono-ui w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
              />
            )}
            <button
              type="button"
              onClick={addGuardrail}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-medium hover:border-[var(--border-accent)] cursor-pointer"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--accent-gold)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{zh ? '添加规则' : 'Add Rule'}</span>
            </button>
          </div>
        </GlassCard>
      </div>

      {/* Right: Editor */}
      <GlassCard
        className="lg:col-span-2 flex flex-col"
        title={activeDoc ? activeDoc.title : zh ? '选择左侧文档' : 'Select a Document'}
        subtitle={activeDoc ? `${activeDoc.format} · rev ${activeDoc.revision}` : undefined}
        rightSlot={
          activeDoc?.writable && (
            <button
              type="button"
              disabled={saving || evalResult.blockedBy.length > 0}
              onClick={handleSave}
              className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存文档' : 'Save'}</span>
            </button>
          )
        }
      >
        {/* Live Guardrail Bar */}
        <div
          className="mb-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
          style={{
            borderColor: evalResult.blockedBy.length > 0 ? 'var(--accent-coral)' : 'var(--border-subtle)',
            background: evalResult.blockedBy.length > 0 ? 'rgba(251, 113, 133, 0.12)' : 'var(--bg-input)',
            color: evalResult.blockedBy.length > 0 ? 'var(--accent-coral)' : 'var(--accent-emerald)',
          }}
        >
          {evalResult.blockedBy.length > 0 ? (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{evalResult.blockedBy.map((v) => v.message).join(' · ')}</span>
            </>
          ) : (
            <>
              {profile.guardrails.length > 0 ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <Shield className="h-4 w-4 shrink-0 opacity-60" />}
              <span style={{ color: 'var(--text-secondary)' }}>
                {profile.guardrails.length > 0
                  ? zh
                    ? `全部 ${profile.guardrails.filter((g) => g.enabled).length} 条自定义护栏规则校验通过`
                    : `Passed all ${profile.guardrails.filter((g) => g.enabled).length} active custom guardrail(s)`
                  : zh
                  ? '实时护栏待命（可在左侧按需添加自定义拦截规则）'
                  : 'Live guardrail engine ready (add custom rules on the left)'}
              </span>
            </>
          )}
        </div>

        <textarea
          value={draft}
          readOnly={!activeDoc?.writable}
          onChange={(e) => setDraft(e.target.value)}
          rows={22}
          className="font-mono-ui w-full flex-1 resize-none rounded-xl border p-3.5 text-xs leading-relaxed outline-none"
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)', color: 'var(--text-primary)' }}
        />
      </GlassCard>
    </div>
  );
};
