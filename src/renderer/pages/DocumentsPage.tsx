import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Lock, Plus, Save, Shield, Trash2 } from 'lucide-react';
import type { DocumentRecord, DocumentSummary, GuardrailRule, HostProfile } from '@shared/types';
import { evaluateGuardrails } from '@shared/guardrails';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import { CantoSelect } from '@renderer/components/UiPrimitives';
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
        if (list[0]) return getApi().documents.get(profile.id, list[0].id);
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
    <div className="grid gap-4 pb-8 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-4">
        <GlassCard
          title={zh ? '工作区文档' : 'Workspace Documents'}
          subtitle={zh ? '按宿主机白名单安全读写' : 'Allowlisted workspace files'}
        >
          <div className="-mx-2 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {docs.map((d) => {
              const active = activeDoc?.id === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => selectDoc(d.id)}
                  className="canto-row flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs cursor-pointer"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    background: active ? 'rgba(232, 179, 102, 0.14)' : undefined,
                    color: active ? 'var(--accent-gold)' : 'var(--text-primary)',
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span className="truncate font-medium">{d.title}</span>
                  </div>
                  {!d.writable && <Lock className="h-3 w-3 shrink-0 opacity-45" />}
                </button>
              );
            })}
            {docs.length === 0 && (
              <div className="py-6 text-center text-xs opacity-55">
                {zh ? '当前主机未配置可浏览文档' : 'No documents declared on this host'}
              </div>
            )}
          </div>
        </GlassCard>

        <GlassCard
          title={zh ? '自定义护栏规则' : 'Custom Guardrails'}
          subtitle={zh ? '实时校验文档内容，防止误写敏感或违规词' : 'Live client-side substring, regex, and length checks'}
          delay={0.07}
        >
          <div className="-mx-2 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {profile.guardrails.map((g) => (
              <div
                key={g.id}
                className="canto-row flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11.5px]"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{g.name}</div>
                  <div className="font-mono-ui truncate text-[10.5px] opacity-55">
                    {g.kind}
                    {'pattern' in g && g.pattern ? `: ${g.pattern}` : ''}
                    {'maxLength' in g && g.maxLength ? `: ≤${g.maxLength}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeGuardrail(g.id)}
                  className="btn-canto-ghost rounded-lg p-1 text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {profile.guardrails.length === 0 && (
              <div className="py-3 text-center text-[11px] opacity-55">
                {zh ? '暂未添加自定义护栏规则' : 'No custom guardrails yet'}
              </div>
            )}
          </div>

          <div className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-hairline)' }}>
            <input
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder={zh ? '规则名称，如：禁止提交私钥' : 'Rule name, e.g. Block API Keys'}
              className="canto-input w-full rounded-xl px-3 py-2 text-xs"
            />
            <CantoSelect
              value={ruleKind}
              onChange={setRuleKind}
              options={[
                { value: 'forbidden-substring', label: zh ? '禁止包含关键词 (substring)' : 'Forbidden Substring' },
                { value: 'regex-block', label: zh ? '正则拦截 (regex)' : 'Regex Block' },
                { value: 'max-length', label: zh ? '最大字数限制 (max-length)' : 'Max Length' },
                { value: 'require-approval', label: zh ? '触发前提醒确认 (approval)' : 'Require Approval' },
              ]}
            />
            {ruleKind === 'max-length' ? (
              <input
                type="number"
                value={ruleMaxLen}
                onChange={(e) => setRuleMaxLen(Number(e.target.value))}
                className="canto-input font-mono-ui w-full rounded-xl px-3 py-2 text-xs"
              />
            ) : (
              <input
                value={rulePattern}
                onChange={(e) => setRulePattern(e.target.value)}
                placeholder={ruleKind === 'regex-block' ? 'sk-[A-Za-z0-9]{20,}' : 'SECRET_TOKEN'}
                className="canto-input font-mono-ui w-full rounded-xl px-3 py-2 text-xs"
              />
            )}
            <button
              type="button"
              onClick={addGuardrail}
              className="btn-canto-secondary flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--accent-gold)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{zh ? '添加护栏规则' : 'Add Guardrail'}</span>
            </button>
          </div>
        </GlassCard>
      </div>

      <GlassCard
        className="lg:col-span-8"
        heroBeam
        title={activeDoc ? activeDoc.title : zh ? '选择左侧文档' : 'Select a Document'}
        subtitle={activeDoc ? `${activeDoc.format} · rev ${activeDoc.revision.slice(0, 12)}` : undefined}
        delay={0.05}
        rightSlot={
          activeDoc?.writable && (
            <button
              type="button"
              disabled={saving || evalResult.blockedBy.length > 0}
              onClick={handleSave}
              className="btn-canto-primary flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold disabled:opacity-40 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存文档' : 'Save'}</span>
            </button>
          )
        }
      >
        <div
          className="mb-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
          style={{
            borderColor: evalResult.blockedBy.length > 0 ? 'rgba(251,113,133,0.4)' : 'var(--border-hairline)',
            background: evalResult.blockedBy.length > 0 ? 'rgba(251, 113, 133, 0.1)' : 'var(--bg-input)',
            color: evalResult.blockedBy.length > 0 ? 'var(--accent-coral)' : 'var(--accent-emerald)',
          }}
        >
          {evalResult.blockedBy.length > 0 ? (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{evalResult.blockedBy.map((v) => v.message).join(' · ')}</span>
            </>
          ) : evalResult.approvalsRequired.length > 0 ? (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span style={{ color: 'var(--accent-amber)' }}>
                {evalResult.approvalsRequired.map((v) => v.message).join(' · ')}
              </span>
            </>
          ) : (
            <>
              {profile.guardrails.length > 0 ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <Shield className="h-4 w-4 shrink-0 opacity-55" />}
              <span style={{ color: 'var(--text-secondary)' }}>
                {profile.guardrails.length > 0
                  ? zh
                    ? `全部 ${profile.guardrails.filter((g) => g.enabled).length} 条自定义护栏规则校验通过`
                    : `Passed all ${profile.guardrails.filter((g) => g.enabled).length} active custom guardrail(s)`
                  : zh
                  ? '实时护栏待命（可在左侧按需添加自定义校验规则）'
                  : 'Live guardrail engine ready'}
              </span>
            </>
          )}
        </div>

        <textarea
          value={draft}
          readOnly={!activeDoc?.writable}
          onChange={(e) => setDraft(e.target.value)}
          rows={22}
          className="canto-input font-mono-ui w-full flex-1 resize-none rounded-xl p-4 text-xs leading-relaxed"
          style={{ background: 'var(--bg-deep)' }}
        />
      </GlassCard>
    </div>
  );
};
