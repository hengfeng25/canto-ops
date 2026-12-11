import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Lock, Pencil, Search, Send, Trash2, Upload } from 'lucide-react';
import type { HostExtensions, HostProfile, MediaItem } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import { playUiSound } from '@renderer/lib/sound';
import type { Lang } from '@renderer/lib/i18n';

interface MediaPageProps {
  lang: Lang;
  profile: HostProfile;
  extensions?: HostExtensions | null;
  onSendMedia?: (mediaId: string) => void;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const MediaPage: React.FC<MediaPageProps> = ({ lang, profile, extensions, onSendMedia, onToast }) => {
  const zh = lang === 'zh-CN';
  const [items, setItems] = useState<MediaItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const writable = extensions?.media.writable ?? true;
  const canSendToBridge = Boolean(onSendMedia && profile.modules.messaging && extensions?.messaging.supportsMedia);

  const loadList = async () => {
    try {
      const list = await getApi().media.list(profile.id);
      setItems(list);
      // Concurrency-2 batched thumbnail loader (DERP friendly)
      const queue = [...list];
      const runWorker = async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          try {
            const t = await getApi().media.thumbnail(profile.id, item.id, item.revision);
            setThumbs((prev) => ({ ...prev, [item.id]: t.dataUrl }));
          } catch {
            // Leave placeholder if a single thumbnail fails
          }
        }
      };
      await Promise.all([runWorker(), runWorker()]);
    } catch (err) {
      onToast('error', zh ? '读取媒体库失败' : 'Failed to load media library', err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    setThumbs({});
    void loadList();
  }, [profile.id]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.id.toLowerCase().includes(q) ||
        (it.description?.toLowerCase().includes(q) ?? false),
    );
  }, [items, query]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      try {
        await getApi().media.upload(profile.id, {
          title: f.name.replace(/\.[^.]+$/, ''),
          kind: f.type.startsWith('audio/') ? 'audio' : f.type.startsWith('video/') ? 'video' : 'image',
          mimeType: f.type || 'image/png',
          contentBase64: base64,
        });
        playUiSound('success');
        onToast('success', zh ? '资源上传成功' : 'Media uploaded', f.name);
        await loadList();
      } catch (err) {
        onToast('error', zh ? '上传失败' : 'Upload failed', err instanceof Error ? err.message : String(err));
      }
    };
    reader.readAsDataURL(f);
    e.target.value = '';
  };

  const handleSaveTitle = async (item: MediaItem) => {
    try {
      const updated = await getApi().media.update(profile.id, item.id, {
        revision: item.revision,
        title: editTitle.trim() || item.title,
      });
      setItems((prev) => prev.map((x) => (x.id === item.id ? updated : x)));
      setEditingId(null);
      playUiSound('success');
      onToast('success', zh ? '名称已更新' : 'Title updated');
    } catch (err) {
      onToast('error', zh ? '更新失败' : 'Update failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await getApi().media.remove(profile.id, id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      onToast('info', zh ? '已删除资源' : 'Media item deleted');
    } catch (err) {
      onToast('error', zh ? '删除失败' : 'Delete failed', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-4 pb-8">
      <GlassCard
        heroBeam
        title={zh ? `媒体与表情包库 (${items.length})` : `Media & Sticker Library (${items.length})`}
        subtitle={
          writable
            ? zh
              ? '支持图片/表情包/音视频素材的弱网分批缩略图加载、上传、重命名与清理。'
              : 'DERP-friendly batched thumbnail gallery with upload, metadata editing, and cleanup.'
            : zh
            ? '宿主机已以只读清单模式挂载素材库，支持检索与一键发送到消息桥接。'
            : 'Mounted from a read-only host list manifest with instant search and messaging send.'
        }
        rightSlot={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 opacity-45" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={zh ? '搜标题 / 标签 / 编号...' : 'Search title, tags, ID...'}
                className="canto-input w-44 rounded-xl py-1.5 pr-3 pl-8 text-xs"
              />
            </div>
            {writable ? (
              <>
                <input ref={fileRef} type="file" accept="image/*,audio/*,video/*" className="hidden" onChange={handleUploadFile} />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="btn-canto-primary flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{zh ? '上传素材' : 'Upload Media'}</span>
                </button>
              </>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)', background: 'var(--bg-input)' }}
              >
                <Lock className="h-3 w-3" />
                <span>{zh ? '只读清单' : 'Read-Only List'}</span>
              </span>
            )}
          </div>
        }
      >
        {filtered.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-2xl border transition-colors hover:border-[var(--border-strong)]"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
              >
                <div className="relative flex h-36 items-center justify-center bg-black/20 p-2">
                  {thumbs[item.id] ? (
                    <img src={thumbs[item.id]} alt={item.title} className="max-h-full max-w-full rounded-lg object-contain" />
                  ) : (
                    <ImageIcon className="h-8 w-8 opacity-30" />
                  )}
                  <span
                    className="font-mono-ui absolute top-2 left-2 rounded-md px-1.5 py-0.5 text-[10px]"
                    style={{ background: 'rgba(6, 9, 17, 0.72)', color: 'var(--accent-gold)' }}
                  >
                    #{item.id}
                  </span>
                </div>
                <div className="flex flex-1 flex-col justify-between p-3">
                  <div>
                    {editingId === item.id && writable ? (
                      <div className="flex gap-1.5">
                        <input
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="canto-input w-full rounded-lg px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveTitle(item)}
                          className="btn-canto-primary rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                        >
                          OK
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold" title={item.title}>
                          {item.title}
                        </span>
                        {writable && (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(item.id);
                                setEditTitle(item.title);
                              }}
                              className="opacity-60 hover:opacity-100 cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(item.id)}
                              className="text-rose-400 opacity-70 hover:opacity-100 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {item.description && (
                      <p className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed opacity-65">
                        {item.description}
                      </p>
                    )}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                    <span className="font-mono-ui text-[10.5px] opacity-55">
                      {(item.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                    {canSendToBridge && (
                      <button
                        type="button"
                        onClick={() => {
                          playUiSound('tick');
                          onSendMedia?.(item.id);
                        }}
                        className="btn-canto-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer"
                        style={{ color: 'var(--accent-gold)' }}
                      >
                        <Send className="h-3 w-3" />
                        <span>{zh ? '去发送' : 'Send'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-10 text-center text-xs opacity-60">
            {query
              ? zh
                ? '没有匹配的素材'
                : 'No matching media items'
              : zh
              ? '资源库为空，点击右上角上传第一个素材。'
              : 'No media items yet. Click Upload Media to add one.'}
          </div>
        )}
      </GlassCard>
    </div>
  );
};
