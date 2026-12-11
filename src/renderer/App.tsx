import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import type {
  Capabilities,
  ConnectionState,
  GlobalSettings,
  HostExtensions,
  HostProfile,
  HostStatus,
  PreparedAction,
  ProfilePatch,
} from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { playUiSound, setSoundEnabled } from '@renderer/lib/sound';
import { TitleBar } from '@renderer/components/TitleBar';
import { Sidebar, type NavId } from '@renderer/components/Sidebar';
import { ToastHost, type ToastItem } from '@renderer/components/ToastHost';
import { ActionApprovalModal } from '@renderer/components/ActionApprovalModal';
import { CommandPalette } from '@renderer/components/CommandPalette';
import { SetupWizardPage } from '@renderer/pages/SetupWizardPage';
import { OverviewPage, type TelemetryHistory } from '@renderer/pages/OverviewPage';
import { ServicesPage } from '@renderer/pages/ServicesPage';
import { DocumentsPage } from '@renderer/pages/DocumentsPage';
import { MemoryPage } from '@renderer/pages/MemoryPage';
import { ModelPage } from '@renderer/pages/ModelPage';
import { MediaPage } from '@renderer/pages/MediaPage';
import { MessagingPage } from '@renderer/pages/MessagingPage';
import { FunLabPage } from '@renderer/pages/FunLabPage';
import { LogsPage } from '@renderer/pages/LogsPage';
import { BackupsPage } from '@renderer/pages/BackupsPage';
import { PanelsPage } from '@renderer/pages/PanelsPage';
import { ProfileSettingsPage } from '@renderer/pages/ProfileSettingsPage';

const DEFAULT_SETTINGS: GlobalSettings = {
  language: 'zh-CN',
  theme: 'dark',
  autoStart: false,
  closeToTray: true,
  notifyServiceDown: true,
  notifyReminders: true,
  notifyHighResource: true,
  backupDownloadDir: '',
  soundEffects: false,
};

const NAV_ORDER: NavId[] = [
  'overview',
  'services',
  'documents',
  'memory',
  'model',
  'media',
  'messaging',
  'shortcuts',
  'logs',
  'backups',
  'panels',
  'settings',
  'wizard',
];

const NAV_HEADER_META: Record<NavId, { zh: [string, string]; en: [string, string] }> = {
  overview: { zh: ['总览仪表盘', '资源曲线 · 隧道状态 · 能力矩阵'], en: ['Overview', 'Sparklines · SSH Tunnel · Capability Matrix'] },
  services: { zh: ['服务与进程', '受控生命周期审批 · 全链路诊断'], en: ['Services', 'Policy-Gated Lifecycle · Diagnostics'] },
  documents: { zh: ['文档与护栏', '工作区受控编辑 · 自定义实时校验'], en: ['Documents & Guardrails', 'Workspace Files · Custom Live Rules'] },
  memory: { zh: ['记忆与 Git', '目录浏览器 · 提交历史与补丁 Diff'], en: ['Memory & Git', 'Tree Explorer · Commit History & Diffs'] },
  model: { zh: ['模型与参数', '提供商预设切换 · 结构化配置调优'], en: ['Models & Config', 'Provider Presets · Structured Tuning'] },
  media: { zh: ['媒体资源库', '弱网限流缩略图 · 素材与表情包库'], en: ['Media Library', 'DERP-Friendly Gallery · Stickers & Assets'] },
  messaging: { zh: ['消息桥接', '直发文本/表情包 · 护栏预检 · 多气泡连发'], en: ['Messaging Bridge', 'Rich Text & Stickers · Guardrails · Cadence'] },
  shortcuts: { zh: ['趣味指令台', '宿主机参数化快捷指令 · 签筒/话题/决断'], en: ['Action Deck', 'Host Shortcuts · Spark & Play Toolbox'] },
  logs: { zh: ['实时日志', '多源 SSE 实时流 · 关键词检索'], en: ['Live Logs', 'Multi-Source SSE Stream · Filtering'] },
  backups: { zh: ['备份与恢复', '快照归档 · 流式 SHA-256 校验下载'], en: ['Backups', 'Snapshots · Streaming SHA-256 Verify'] },
  panels: { zh: ['自定义面板', '沙盒隔离内嵌视图 · 动态 SSH 转发'], en: ['Web Panels', 'Sandboxed Embedded Views · Dynamic Forwarding'] },
  settings: { zh: ['配置与设置', '路线 · 模块开关 · 面板 · 提醒与音效'], en: ['Profile & Settings', 'Routes · Modules · Panels · Reminders'] },
  wizard: { zh: ['新增远端主机', '5 步引导配置 · 实时连通性探测'], en: ['Add Remote Host', '5-Step Guided Setup · Live Probes'] },
};

/* Bilibili Vibecoding directional spring + soft blur page transition */
const pageTransitionVariants = {
  initial: (dir: number) => ({
    opacity: 0,
    y: dir >= 0 ? 20 : -20,
    scale: 0.986,
    filter: 'blur(6px)',
  }),
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    filter: 'blur(0px)',
    transition: {
      duration: 0.28,
      ease: [0.22, 1, 0.36, 1] as const,
    },
  },
  exit: (dir: number) => ({
    opacity: 0,
    y: dir >= 0 ? -14 : 14,
    scale: 0.99,
    filter: 'blur(4px)',
    transition: {
      duration: 0.16,
      ease: [0.4, 0, 1, 1] as const,
    },
  }),
};

export const App: React.FC = () => {
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_SETTINGS);
  const [profiles, setProfiles] = useState<HostProfile[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<NavId>('overview');
  const [navDir, setNavDir] = useState(1);

  const [connection, setConnection] = useState<ConnectionState | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [extensions, setExtensions] = useState<HostExtensions | null>(null);
  const [status, setStatus] = useState<HostStatus | null>(null);
  const [telemetryByProfile, setTelemetryByProfile] = useState<Record<string, TelemetryHistory>>({});
  const [pendingAction, setPendingAction] = useState<PreparedAction | null>(null);
  const [committing, setCommitting] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Cross-page handoffs (FunLab/Media -> Messaging, CommandPalette -> specific Web Panel)
  const [messagingDraft, setMessagingDraft] = useState<string | null>(null);
  const [messagingMediaId, setMessagingMediaId] = useState<string | null>(null);
  const [targetPanelId, setTargetPanelId] = useState<string | null>(null);

  const prevNavRef = useRef<NavId>('overview');
  const activeIdRef = useRef<string | null>(null);
  const refreshSeqRef = useRef(0);
  const lastSampleAtRef = useRef<Record<string, string>>({});
  const manuallyDisconnectedRef = useRef<Record<string, boolean>>({});

  activeIdRef.current = activeId;

  // Global Ctrl+K / Cmd+K (plus main-process shortcut emitted from focused WebContentsView)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    const unsubPanelKey = getApi().panels.onCommandShortcut(() => {
      setCommandOpen((o) => !o);
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      unsubPanelKey();
    };
  }, []);

  // Suspend native WebContentsView whenever any React modal overlay is open so overlays never hide behind panels
  useEffect(() => {
    const overlayActive = commandOpen || Boolean(pendingAction);
    getApi().panels.suspend(overlayActive).catch(() => {});
  }, [commandOpen, pendingAction]);

  // Sync tactile UI audio preference
  useEffect(() => {
    setSoundEnabled(Boolean(settings.soundEffects));
  }, [settings.soundEffects]);

  const pushToast = useCallback(
    (tone: ToastItem['tone'], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((x) => x.id !== id));
      }, 4600);
    },
    [],
  );

  const activeProfile = profiles.find((p) => p.id === activeId) ?? null;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.lang = settings.language;
  }, [settings.theme, settings.language]);

  const reloadProfiles = useCallback(async () => {
    const api = getApi();
    const [list, curId, cfg] = await Promise.all([
      api.profiles.list(),
      api.profiles.getActiveId(),
      api.settings.get().catch(() => DEFAULT_SETTINGS),
    ]);
    setSettings({ ...DEFAULT_SETTINGS, ...cfg });
    setProfiles(list);
    setActiveId(curId ?? list[0]?.id ?? null);
  }, []);

  useEffect(() => {
    void reloadProfiles();
  }, [reloadProfiles]);

  const refreshHost = useCallback(async (profile: HostProfile, isPoll = false) => {
    if (isPoll && manuallyDisconnectedRef.current[profile.id]) return;
    const seq = ++refreshSeqRef.current;
    const api = getApi();
    const conn = await api.connection.get(profile.id).catch(() => null);
    if (activeIdRef.current !== profile.id || seq !== refreshSeqRef.current) return;
    setConnection(conn);
    if (!profile.ops.enabled) {
      setCapabilities(null);
      setExtensions(null);
      setStatus(null);
      return;
    }
    if (isPoll && conn?.phase === 'disconnected') return;
    const [caps, ext, st] = await Promise.all([
      api.host.getCapabilities(profile.id).catch(() => null),
      api.host.getExtensions(profile.id).catch(() => null),
      api.host.getStatus(profile.id).catch(() => null),
    ]);
    if (activeIdRef.current !== profile.id || seq !== refreshSeqRef.current) return;
    setCapabilities(caps);
    setExtensions(ext);
    setStatus(st);
    if (st && lastSampleAtRef.current[profile.id] !== st.sampledAt) {
      lastSampleAtRef.current[profile.id] = st.sampledAt;
      const res = st.resources;
      const memPct = res.memoryTotalBytes > 0 ? (res.memoryUsedBytes / res.memoryTotalBytes) * 100 : 0;
      const diskPct = res.diskTotalBytes > 0 ? (res.diskUsedBytes / res.diskTotalBytes) * 100 : 0;
      setTelemetryByProfile((prev) => {
        const cur = prev[profile.id] ?? { cpu: [], mem: [], disk: [] };
        return {
          ...prev,
          [profile.id]: {
            cpu: [...cur.cpu.slice(-19), res.cpuPercent],
            mem: [...cur.mem.slice(-19), memPct],
            disk: [...cur.disk.slice(-19), diskPct],
          },
        };
      });
    }
  }, []);

  useEffect(() => {
    if (!activeProfile) {
      setConnection(null);
      setCapabilities(null);
      setExtensions(null);
      setStatus(null);
      return;
    }
    void refreshHost(activeProfile, false);
    const api = getApi();
    const unsub = api.connection.onChange((state) => {
      if (state.profileId === activeProfile.id) {
        if (state.phase === 'disconnected') {
          manuallyDisconnectedRef.current[activeProfile.id] = true;
        } else if (state.phase === 'connecting' || state.phase === 'connected') {
          manuallyDisconnectedRef.current[activeProfile.id] = false;
        }
        setConnection(state);
        if (state.ops === 'connected') {
          void refreshHost(activeProfile, false);
        }
      }
    });
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshHost(activeProfile, true);
      }
    }, 30_000);
    return () => {
      unsub();
      clearInterval(poll);
    };
  }, [activeProfile?.id, refreshHost]);

  const navigate = (next: NavId) => {
    const oldIdx = NAV_ORDER.indexOf(prevNavRef.current);
    const newIdx = NAV_ORDER.indexOf(next);
    setNavDir(newIdx >= oldIdx ? 1 : -1);
    prevNavRef.current = next;
    if (next !== 'panels') {
      getApi().panels.hide().catch(() => {});
    }
    setActiveNav(next);
  };

  const handleOpenPanel = (panelId: string) => {
    setTargetPanelId(panelId);
    navigate('panels');
  };

  const handleSwitchProfile = async (id: string) => {
    await getApi().profiles.setActive(id);
    setActiveId(id);
    setPendingAction(null);
    setCapabilities(null);
    setExtensions(null);
    setStatus(null);
    navigate('overview');
  };

  const handleImportProfile = async (raw: string) => {
    const imported = await getApi().profiles.importJson(raw);
    await reloadProfiles();
    setActiveId(imported.id);
    navigate('overview');
    pushToast('success', settings.language === 'zh-CN' ? '导入成功' : 'Profile imported', imported.name);
  };

  const handleUpdateSettings = async (patch: Partial<GlobalSettings>) => {
    const next = await getApi().settings.update(patch);
    setSettings({ ...DEFAULT_SETTINGS, ...next });
  };

  const handleUpdateProfile = async (patch: ProfilePatch) => {
    if (!activeProfile) return;
    const updated = await getApi().profiles.update(activeProfile.id, patch);
    setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleDeleteProfile = async (id: string) => {
    await getApi().profiles.remove(id);
    await reloadProfiles();
    navigate('overview');
    pushToast('info', settings.language === 'zh-CN' ? '配置已删除' : 'Profile removed');
  };

  const handleReconnect = () => {
    if (!activeProfile) return;
    manuallyDisconnectedRef.current[activeProfile.id] = false;
    void getApi().connection.reconnect(activeProfile.id).then((st) => {
      setConnection(st);
      void refreshHost(activeProfile, false);
    });
  };

  const handleCommitAction = async (prepared: PreparedAction) => {
    if (!activeProfile) return;
    setCommitting(true);
    try {
      const job = await getApi().host.commitAction(activeProfile.id, prepared.jobId, prepared.ackNonce);
      setPendingAction(null);
      if (job.status === 'succeeded') {
        playUiSound('success');
        pushToast('success', settings.language === 'zh-CN' ? '操作执行成功' : 'Action succeeded', prepared.action.kind);
      } else if (job.status === 'failed' || job.status === 'expired') {
        playUiSound('error');
        pushToast('error', settings.language === 'zh-CN' ? '操作失败' : 'Action failed', job.error.message);
      }
      await refreshHost(activeProfile, false);
    } catch (err) {
      playUiSound('error');
      pushToast('error', settings.language === 'zh-CN' ? '提交失败' : 'Commit failed', err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  };

  const headerPair = NAV_HEADER_META[activeNav][settings.language === 'zh-CN' ? 'zh' : 'en'];

  return (
    <MotionConfig reducedMotion="user">
      <div className="canto-shell flex h-screen w-screen flex-col overflow-hidden">
        {/* Whisper Architectural Dot-Matrix + Drifting Ambient Orbs */}
        <div className="canto-dot-grid pointer-events-none fixed inset-0" aria-hidden="true" />
        <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
          <div className="ambient-orb-periwinkle absolute -top-24 left-56 h-80 w-80 rounded-full bg-[#84a5db]/12 blur-3xl" />
          <div className="ambient-orb-gold absolute -bottom-28 right-24 h-80 w-80 rounded-full bg-[#e8b366]/11 blur-3xl" />
          <div className="ambient-orb-cyan absolute top-1/2 left-1/3 h-64 w-64 rounded-full bg-sky-400/7 blur-3xl" />
        </div>

        <TitleBar
          theme={settings.theme}
          lang={settings.language}
          onToggleTheme={() =>
            void handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
          onToggleLang={() =>
            void handleUpdateSettings({ language: settings.language === 'zh-CN' ? 'en' : 'zh-CN' })
          }
          profiles={profiles}
          activeProfile={activeProfile}
          connection={connection}
          onSwitchProfile={(id) => void handleSwitchProfile(id)}
          onOpenWizard={() => {
            if (activeProfile) navigate('wizard');
          }}
          onOpenCommand={() => setCommandOpen(true)}
          onClickConnection={() => activeProfile && navigate('services')}
        />

        <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
          {!activeProfile ? (
            <main className="flex-1 overflow-y-auto p-6">
              <SetupWizardPage
                lang={settings.language}
                onImportJson={handleImportProfile}
                onComplete={async (id) => {
                  await reloadProfiles();
                  setActiveId(id);
                  navigate('overview');
                }}
                onToast={pushToast}
              />
            </main>
          ) : (
            <>
              <Sidebar
                lang={settings.language}
                activeNav={activeNav}
                onSelect={navigate}
                profile={activeProfile}
                capabilities={capabilities}
                connection={connection}
              />

              <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
                {/* Animated Header Strip + Sweeping Starlight Beam on Sidebar Switch */}
                <div className="relative flex shrink-0 items-center justify-between px-6 pt-4 pb-2.5">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={`${activeProfile.id}:${activeNav}:hdr`}
                      initial={{ opacity: 0, x: -12, filter: 'blur(4px)' }}
                      animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                      exit={{ opacity: 0, x: 12, filter: 'blur(4px)' }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      className="flex items-baseline gap-2.5"
                    >
                      <h1 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                        {headerPair[0]}
                      </h1>
                      <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {headerPair[1]}
                      </span>
                    </motion.div>
                  </AnimatePresence>

                  {/* Signature Starlight Sweep Beam */}
                  <motion.div
                    key={`beam-${activeProfile.id}-${activeNav}`}
                    initial={{ scaleX: 0, opacity: 0.95 }}
                    animate={{ scaleX: 1, opacity: 0.42 }}
                    transition={{ duration: 0.48, ease: [0.22, 1, 0.36, 1] }}
                    className="pointer-events-none absolute right-6 bottom-0 left-6 h-px origin-left bg-gradient-to-r from-sky-400/75 via-[#e8b366]/70 to-transparent"
                  />
                </div>

                {/* Animated Page Viewport */}
                <div className="relative min-h-0 flex-1 overflow-y-auto px-6 pt-3">
                  <AnimatePresence mode="wait" custom={navDir} initial={false}>
                    <motion.div
                      key={`${activeProfile.id}:${activeNav}`}
                      custom={navDir}
                      variants={pageTransitionVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className="h-full"
                    >
                      {activeNav === 'overview' && (
                        <OverviewPage
                          lang={settings.language}
                          profile={activeProfile}
                          connection={connection}
                          status={status}
                          capabilities={capabilities}
                          telemetryHistory={telemetryByProfile[activeProfile.id]}
                          onRefresh={() => void refreshHost(activeProfile, false)}
                          onReconnect={handleReconnect}
                          onNavigate={navigate}
                        />
                      )}
                      {activeNav === 'services' && (
                        <ServicesPage
                          lang={settings.language}
                          profile={activeProfile}
                          status={status}
                          capabilities={capabilities}
                          onRefresh={() => void refreshHost(activeProfile, false)}
                          onRequestApproval={setPendingAction}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'documents' && (
                        <DocumentsPage
                          lang={settings.language}
                          profile={activeProfile}
                          onUpdateProfile={handleUpdateProfile}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'memory' && (
                        <MemoryPage lang={settings.language} profile={activeProfile} onToast={pushToast} />
                      )}
                      {activeNav === 'model' && (
                        <ModelPage
                          lang={settings.language}
                          profile={activeProfile}
                          status={status}
                          onRequestApproval={setPendingAction}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'media' && (
                        <MediaPage
                          lang={settings.language}
                          profile={activeProfile}
                          extensions={extensions}
                          onSendMedia={(mediaId) => {
                            setMessagingMediaId(mediaId);
                            navigate('messaging');
                          }}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'messaging' && (
                        <MessagingPage
                          lang={settings.language}
                          profile={activeProfile}
                          extensions={extensions}
                          initialText={messagingDraft}
                          initialMediaId={messagingMediaId}
                          onConsumeInitial={() => {
                            setMessagingDraft(null);
                            setMessagingMediaId(null);
                          }}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'shortcuts' && (
                        <FunLabPage
                          lang={settings.language}
                          profile={activeProfile}
                          onSendToMessaging={
                            activeProfile.modules.messaging
                              ? (txt) => {
                                  setMessagingDraft(txt);
                                  navigate('messaging');
                                }
                              : undefined
                          }
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'logs' && (
                        <LogsPage lang={settings.language} profile={activeProfile} capabilities={capabilities} />
                      )}
                      {activeNav === 'backups' && (
                        <BackupsPage
                          lang={settings.language}
                          profile={activeProfile}
                          onRequestApproval={setPendingAction}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'panels' && (
                        <PanelsPage
                          lang={settings.language}
                          profile={activeProfile}
                          initialPanelId={targetPanelId}
                          onOpenSettings={() => navigate('settings')}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'settings' && (
                        <ProfileSettingsPage
                          lang={settings.language}
                          profile={activeProfile}
                          globalSettings={settings}
                          onUpdateProfile={handleUpdateProfile}
                          onDeleteProfile={handleDeleteProfile}
                          onImportProfile={handleImportProfile}
                          onUpdateSettings={handleUpdateSettings}
                          onToast={pushToast}
                        />
                      )}
                      {activeNav === 'wizard' && (
                        <SetupWizardPage
                          lang={settings.language}
                          onImportJson={handleImportProfile}
                          onCancel={() => navigate('overview')}
                          onComplete={async (id) => {
                            await reloadProfiles();
                            setActiveId(id);
                            navigate('overview');
                          }}
                          onToast={pushToast}
                        />
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </main>
            </>
          )}
        </div>

        <CommandPalette
          open={commandOpen}
          onClose={() => setCommandOpen(false)}
          lang={settings.language}
          theme={settings.theme}
          soundEnabled={Boolean(settings.soundEffects)}
          profiles={profiles}
          activeProfile={activeProfile}
          onNavigate={navigate}
          onOpenPanel={handleOpenPanel}
          onSwitchProfile={(id) => void handleSwitchProfile(id)}
          onReconnect={handleReconnect}
          onToggleTheme={() =>
            void handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
          onToggleLang={() =>
            void handleUpdateSettings({ language: settings.language === 'zh-CN' ? 'en' : 'zh-CN' })
          }
          onToggleSound={() => {
            const next = !settings.soundEffects;
            if (next) playUiSound('success', true);
            void handleUpdateSettings({ soundEffects: next });
          }}
        />

        <ActionApprovalModal
          lang={settings.language}
          prepared={pendingAction}
          busy={committing}
          onCancel={() => setPendingAction(null)}
          onConfirm={(p) => void handleCommitAction(p)}
        />

        <ToastHost
          items={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((x) => x.id !== id))}
        />
      </div>
    </MotionConfig>
  );
};
