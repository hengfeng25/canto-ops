import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type {
  Capabilities,
  ConnectionState,
  GlobalSettings,
  HostProfile,
  HostStatus,
  PreparedAction,
  ProfilePatch,
} from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { TitleBar } from '@renderer/components/TitleBar';
import { Sidebar, type NavId } from '@renderer/components/Sidebar';
import { ToastHost, type ToastItem } from '@renderer/components/ToastHost';
import { ActionApprovalModal } from '@renderer/components/ActionApprovalModal';
import { SetupWizardPage } from '@renderer/pages/SetupWizardPage';
import { OverviewPage } from '@renderer/pages/OverviewPage';
import { ServicesPage } from '@renderer/pages/ServicesPage';
import { DocumentsPage } from '@renderer/pages/DocumentsPage';
import { MemoryPage } from '@renderer/pages/MemoryPage';
import { ModelPage } from '@renderer/pages/ModelPage';
import { MediaPage } from '@renderer/pages/MediaPage';
import { MessagingPage } from '@renderer/pages/MessagingPage';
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
};

const NAV_ORDER: NavId[] = [
  'overview',
  'services',
  'documents',
  'memory',
  'model',
  'media',
  'messaging',
  'logs',
  'backups',
  'panels',
  'settings',
  'wizard',
];

export const App: React.FC = () => {
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_SETTINGS);
  const [profiles, setProfiles] = useState<HostProfile[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<NavId>('overview');
  const [navDir, setNavDir] = useState(1);

  const [connection, setConnection] = useState<ConnectionState | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [status, setStatus] = useState<HostStatus | null>(null);
  const [pendingAction, setPendingAction] = useState<PreparedAction | null>(null);
  const [committing, setCommitting] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const prevNavRef = useRef<NavId>('overview');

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
    setSettings(cfg);
    setProfiles(list);
    setActiveId(curId ?? list[0]?.id ?? null);
  }, []);

  useEffect(() => {
    void reloadProfiles();
  }, [reloadProfiles]);

  const refreshHost = useCallback(
    async (profile: HostProfile) => {
      const api = getApi();
      const conn = await api.connection.get(profile.id).catch(() => null);
      setConnection(conn);
      if (!profile.ops.enabled) {
        setCapabilities(null);
        setStatus(null);
        return;
      }
      const [caps, st] = await Promise.all([
        api.host.getCapabilities(profile.id).catch(() => null),
        api.host.getStatus(profile.id).catch(() => null),
      ]);
      setCapabilities(caps);
      setStatus(st);
    },
    [],
  );

  useEffect(() => {
    if (!activeProfile) {
      setConnection(null);
      setCapabilities(null);
      setStatus(null);
      return;
    }
    void refreshHost(activeProfile);
    const api = getApi();
    const unsub = api.connection.onChange((state) => {
      if (state.profileId === activeProfile.id) {
        setConnection(state);
        if (state.ops === 'connected') {
          void refreshHost(activeProfile);
        }
      }
    });
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshHost(activeProfile);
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

  const handleSwitchProfile = async (id: string) => {
    await getApi().profiles.setActive(id);
    setActiveId(id);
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
    setSettings(next);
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

  const handleCommitAction = async (prepared: PreparedAction) => {
    if (!activeProfile) return;
    setCommitting(true);
    try {
      const job = await getApi().host.commitAction(activeProfile.id, prepared.jobId, prepared.ackNonce);
      setPendingAction(null);
      if (job.status === 'succeeded') {
        pushToast('success', settings.language === 'zh-CN' ? '操作执行成功' : 'Action succeeded', prepared.action.kind);
      } else if (job.status === 'failed' || job.status === 'expired') {
        pushToast('error', settings.language === 'zh-CN' ? '操作失败' : 'Action failed', job.error.message);
      }
      await refreshHost(activeProfile);
    } catch (err) {
      pushToast('error', settings.language === 'zh-CN' ? '提交失败' : 'Commit failed', err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="canto-shell flex h-screen w-screen flex-col overflow-hidden">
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

            <main className="relative min-w-0 flex-1 overflow-y-auto p-5">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={`${activeProfile.id}:${activeNav}`}
                  initial={{ opacity: 0, y: navDir * 14, scale: 0.992, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, y: -navDir * 10, scale: 0.994, filter: 'blur(3px)' }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="h-full"
                >
                  {activeNav === 'overview' && (
                    <OverviewPage
                      lang={settings.language}
                      profile={activeProfile}
                      connection={connection}
                      status={status}
                      capabilities={capabilities}
                      onRefresh={() => void refreshHost(activeProfile)}
                      onReconnect={() => void getApi().connection.reconnect(activeProfile.id).then(setConnection)}
                      onNavigate={navigate}
                    />
                  )}
                  {activeNav === 'services' && (
                    <ServicesPage
                      lang={settings.language}
                      profile={activeProfile}
                      status={status}
                      capabilities={capabilities}
                      onRefresh={() => void refreshHost(activeProfile)}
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
                    <MediaPage lang={settings.language} profile={activeProfile} onToast={pushToast} />
                  )}
                  {activeNav === 'messaging' && (
                    <MessagingPage lang={settings.language} profile={activeProfile} onToast={pushToast} />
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
            </main>
          </>
        )}
      </div>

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
  );
};
