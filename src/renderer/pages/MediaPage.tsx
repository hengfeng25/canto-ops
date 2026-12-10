import React, { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Pencil, Trash2, Upload } from 'lucide-react';
import type { HostProfile, MediaItem } from '@shared/types';
import { getApi } from '@renderer/lib/api';
import { GlassCard } from '@renderer/components/GlassCard';
import type { Lang } from '@renderer/lib/i18n';

interface MediaPageProps {
  lang: Lang;
  profile: HostProfile;
  onToast: (tone: 'success' | 'error' | 'info' | 'warning', title: string, detail?: string) => void;
}

export const MediaPage: React.FC<MediaPageProps> = ({ lang, profile, onToast }) => {
  const zh = lang === 'zh-CN';
  const [items, setItems] = useState<MediaItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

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
        title={zh ? '媒体与素材资源库' : 'Media & Asset Library'}
        subtitle={
          zh
            ? '支持图片/表情包/音视频素材的弱网分批缩略图加载、上传、重命名与清理。'
            : 'DERP-friendly batched thumbnail gallery with upload, metadata editing, and cleanup.'
        }
        rightSlot={
          <>
            <input ref={fileRef} type="file" accept="image/*,audio/*,video/*" className="hidden" onChange={handleUploadFile} />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{zh ? '上传素材' : 'Upload Media'}</span>
            </button>
          </>
        }
      >
        {items.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col overflow-hidden rounded-2xl border"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)' }}
              >
                <div className="flex h-36 items-center justify-center bg-black/20 p-2">
                  {thumbs[item.id] ? (
                    <img src={thumbs[item.id]} alt={item.title} className="max-h-full max-w-full rounded-lg object-contain" />
                  ) : (
                    <ImageIcon className="h-8 w-8 opacity-30" />
                  )}
                </div>
                <div className="p-3">
                  {editingId === item.id ? (
                    <div className="flex gap-1.5">
                      <input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full rounded-lg border px-2 py-1 text-xs outline-none"
                        style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-deep)', color: 'var(--text-primary)' }}
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveTitle(item)}
                        className="rounded-lg bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        OK
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold">{item.title}</span>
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
                    </div>
                  )}
                  <div className="font-mono-ui mt-1 text-[10.5px] opacity-55">
                    {item.kind} · {(item.sizeBytes / 1024).toFixed(1)} KB
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-10 text-center text-xs opacity-60">
            {zh ? '资源库为空，点击右上角上传第一个素材。' : 'No media items yet. Click Upload Media to add one.'}
          </div>
        )}
      </GlassCard>
    </div>
  );
};
