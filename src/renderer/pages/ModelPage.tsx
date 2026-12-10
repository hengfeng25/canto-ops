import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Save, Sliders } from 'lucide-react';
import type { AgentConfig, HostProfile, HostStatus, JsonObject, ModelState, PreparedAction } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface ModelPageProps {
  lang: Lang;
  profile: HostProfile;
  status: HostStatus | null;
  onRequestApproval: (prepared: PreparedAction) => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const ModelPage: React.FC<ModelPageProps> = ({
  lang,
  profile,
  status,
  onRequestApproval,
  onToast,
}) => {
  const zh = lang === 'zh-CN';
  const [modelState, setModelState] = useState<ModelState | null>(null);
  const [agentConfig, setAgentConfig] = useState<AgentConfig | null>(null);
  const [jsonDraft, setJsonDraft] = useState('{}');
  const [restartSvcId, setRestartSvcId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [m, c] = await Promise.all([
        getApi().model.get(profile.id).catch(() => null),
        getApi().model.getAgentConfig(profile.id).catch(() => null),
      ]);
      setModelState(m);
      setAgentConfig(c);
      if (c) setJsonDraft(JSON.stringify(c.settings, null, 2));
    } catch (err) {
      onToast('error', zh ? '读取模型配置失败' : 'Failed to load model settings', err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, [profile.id]);

  const handleSwitchPreset = async (presetId: string) => {
    if (!modelState) return;
    setBusy(true);
    try {
      const next = await getApi().model.switchPreset(profile.id, modelState.revision, presetId);
      setModelState(next);
      onToast('success', zh ? '模型预设已切换' : 'Model preset switched', presetId);
    } catch (err) {
      onToast('error', zh ? '切换失败' : 'Switch failed', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!agentConfig) return;
    let parsed: JsonObject;
    try {
      parsed = JSON.parse(jsonDraft) as JsonObject;
    } catch {
      onToast('error', zh ? 'JSON 格式有误' : 'Invalid JSON syntax');
      return;
    }
    setBusy(true);
    try {
      const res = await getApi().model.patchAgentConfig(
        profile.id,
        agentConfig.revision,
        parsed,
        restartSvcId || undefined,
      );
      setAgentConfig(res.config);
      setJsonDraft(JSON.stringify(res.config.settings, null, 2));
      onToast('success', zh ? '参数配置已保存' : 'Agent config saved');
      if (res.restartAction) {
        onRequestApproval(res.restartAction);
      }
    } catch (err) {
      onToast('error', zh ? '保存失败' : 'Save failed', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pb-8">
      <GlassCard
        title={zh ? '多模型提供商预设 (Provider Presets)' : 'LLM Provider Presets'}
        subtitle={
          zh
            ? '支持 OpenAI / DeepSeek / Anthropic / Gemini / 本地 Ollama 等任意在宿主机 config.yaml 中声明的预设。'
            : 'Switch between any OpenAI-compatible, Anthropic, Gemini, or local Ollama presets configured on your host.'
        }
      >
        {modelState && modelState.presets.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-3">
            {modelState.presets.map((p) => {
              const active = p.id === modelState.activePresetId;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy}
                  onClick={() => handleSwitchPreset(p.id)}
                  className="rounded-2xl border p-4 text-left transition-all cursor-pointer"
                  style={{
                    borderColor: active ? 'var(--border-accent)' : 'var(--border-subtle)',
                    background: active ? 'rgba(226, 164, 88, 0.14)' : 'var(--bg-input)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      <Cpu className="h-3.5 w-3.5" style={{ color: 'var(--accent-gold)' }} />
                      {p.name}
                    </span>
                    {active && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                  </div>
                  <div className="font-mono-ui mt-2 text-[11px] opacity-80">{p.model}</div>
                  <div className="mt-1 truncate text-[10.5px] opacity-55">
                    {p.provider}
                    {p.baseUrl ? ` · ${p.baseUrl}` : ''}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="py-5 text-center text-xs opacity-60">
            {zh ? '当前主机未声明模型预设列表。' : 'No model presets configured on this host.'}
          </div>
        )}
      </GlassCard>

      <GlassCard
        title={zh ? '通用 Agent 运行参数 (Structured Config)' : 'Structured Agent Configuration'}
        subtitle={agentConfig ? `${agentConfig.name} · rev ${agentConfig.revision}` : undefined}
        rightSlot={
          agentConfig && (
            <div className="flex items-center gap-2">
              {status && status.services.length > 0 && (
                <select
                  value={restartSvcId}
                  onChange={(e) => setRestartSvcId(e.target.value)}
                  className="rounded-xl border px-2.5 py-1.5 text-xs outline-none"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-secondary)' }}
                >
                  <option value="">{zh ? '保存后不重启服务' : 'Save only (no restart)'}</option>
                  {status.services
                    .filter((s) => s.allowRestart)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {zh ? `保存后重启 ${s.name}` : `Restart ${s.name} after save`}
                      </option>
                    ))}
                </select>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveConfig}
                className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{zh ? '应用参数' : 'Apply Config'}</span>
              </button>
            </div>
          )
        }
      >
        {agentConfig ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs opacity-70">
              <Sliders className="h-3.5 w-3.5" />
              <span>
                {zh
                  ? '以 JSON 结构编辑任意键值对，宿主机将以原子写方式持久化并校验版本号 (optimistic lock)。'
                  : 'Edit arbitrary structured config fields with optimistic revision locking on the host.'}
              </span>
            </div>
            <textarea
              value={jsonDraft}
              onChange={(e) => setJsonDraft(e.target.value)}
              rows={14}
              className="font-mono-ui w-full rounded-xl border p-3.5 text-xs leading-relaxed outline-none"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-deep)', color: 'var(--text-primary)' }}
            />
          </div>
        ) : (
          <div className="py-5 text-center text-xs opacity-60">
            {zh ? '当前主机未启用 agent-config 端点。' : 'Agent configuration endpoint is disabled on this host.'}
          </div>
        )}
      </GlassCard>
    </div>
  );
};
