import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, X, Filter, Edit2, Trash2, Settings, Star, ImageOff, Layers, Loader2, AlertCircle } from 'lucide-react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Underline from '@tiptap/extension-underline';
import { GalleryItem, STORAGE_KEYS, UserProfile } from '../types';
import { storage } from '../utils/storage';
import { imageManager } from '../utils/imageManager';
import { useThumbRefresh } from '../utils/maintenance';
import { ImageUploader } from '../components/ImageUploader';
import { ImageViewer } from '../components/ImageViewer';
import { ImagePlaceholder } from '../components/ImagePlaceholder';
import { ConfirmDialog } from '../components/ConfirmDialog';
import ItemInteractions from '../components/ItemInteractions';
import {
  coverAfterRemoval,
  dedupeIds,
  deleteMediaBatchQuietly,
  deleteMediaQuietly,
  newMediaId,
  resolveCoverId,
} from '../utils/media';

const STORAGE_KEY = 'personal_space_gallery';

type PendingConfirm =
  | { kind: 'deleteItem'; itemId: string; title: string }
  | { kind: 'deletePhoto'; itemId: string; imageId: string; index: number }
  | { kind: 'clearPhotos'; itemId: string; count: number }
  | { kind: 'deleteCategory'; category: string; count: number };

export default function Gallery() {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [categories, setCategories] = useState<string[]>(() => {
    const saved = storage.get<string[]>(STORAGE_KEYS.GALLERY_CATEGORIES);
    return saved && saved.length > 0 ? saved : ['全部', '摄影', '绘画', '设计'];
  });
  const [activeCategory, setActiveCategory] = useState('全部');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [newCatName, setNewCatName] = useState('');
  const [selectedItem, setSelectedItem] = useState<GalleryItem | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  /** 缩略图地址：列表与网格使用，原图地址保留给大图查看 */
  const [displayUrls, setDisplayUrls] = useState<Record<string, string>>({});
  // 后台补图完成后把新地址并进来，列表当场换成小图，无需刷新页面
  useThumbRefresh((updates) => setDisplayUrls((prev) => ({ ...prev, ...updates })));
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerImages, setViewerImages] = useState<string[]>([]);
  const [formError, setFormError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveStage, setSaveStage] = useState('');
  const [uploading, setUploading] = useState(false);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  /** 提交锁：防止连点保存触发并发写入，导致记录互相覆盖、云存储堆出重复文件 */
  const savingRef = useRef(false);

  /** 本次编辑会话内新上传、尚未提交的图片，取消时需要清理，否则会成为云存储里的孤儿文件 */
  const sessionUploads = useRef<string[]>([]);

  const [formData, setFormData] = useState({
    title: '',
    description: '',
    imageIds: [] as string[],
    coverId: '',
    category: '摄影',
    story: '',
  });

  const storyEditor = useEditor({
    extensions: [StarterKit, Underline, Placeholder.configure({ placeholder: '写下这个作品背后的故事...' })],
    content: '',
  });

  const [userName, setUserName] = useState('你的名字');
  useEffect(() => {
    const profile = storage.get<UserProfile>(STORAGE_KEYS.PROFILE);
    if (profile?.name) setUserName(profile.name);
  }, []);

  useEffect(() => {
    const saved = storage.get<GalleryItem[]>(STORAGE_KEY);
    setItems(saved || []);
  }, []);

  useEffect(() => {
    if (showAddModal || showDetailModal || showCategoryManager || viewerOpen) document.body.style.overflow = 'hidden';
    else document.body.style.overflow = '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [showAddModal, showDetailModal, showCategoryManager, viewerOpen]);

  useEffect(() => {
    let cancelled = false;
    const loadImageUrls = async () => {
      const allImageIds = new Set<string>();
      items.forEach((item) => {
        item.imageUrls?.forEach((id) => allImageIds.add(id));
      });
      // 已缓存的 URL 直接复用，避免每次列表变更都为每张图重新签发
      const missing = Array.from(allImageIds).filter((id) => !imageUrls[id]);
      if (missing.length === 0) return;

      // 批量签发：整个列表最多 2 次签名请求（缩略图 1 次 + 原图 1 次），
      // 取代逐张各发 1 次请求（20 张图 = 40 次往返）
      const [fullMap, displayMap] = await Promise.all([
        imageManager.getImageUrls(missing),
        imageManager.getDisplayUrls(missing),
      ]);
      if (cancelled) return;
      setImageUrls((prev) => ({ ...prev, ...fullMap }));
      // 列表只加载缩略图：单张约 30–40KB，相对原图的 600KB 下降 90% 以上
      setDisplayUrls((prev) => {
        const next = { ...prev };
        missing.forEach((id) => {
          next[id] = displayMap[id] || fullMap[id] || prev[id] || '';
        });
        return next;
      });
    };
    void loadImageUrls();
    return () => {
      cancelled = true;
    };
  }, [items]);

  const sortedItems = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const filteredItems =
    activeCategory === '全部' ? sortedItems : sortedItems.filter((item) => item.category === activeCategory);

  /** 精确封面：显式字段优先，其次第一张，都没有则返回 null */
  const coverOf = (item: GalleryItem): { id: string | null; url: string } => {
    const id = resolveCoverId(item.imageUrls, item.coverImageId);
    if (!id) return { id: null, url: '' };
    return { id, url: displayUrls[id] || imageUrls[id] || '' };
  };

  const getItemUrls = (item: GalleryItem): string[] =>
    (item.imageUrls || []).map((id) => imageUrls[id]).filter(Boolean);

  const persistItems = (next: GalleryItem[]) => {
    setItems(next);
    storage.set(STORAGE_KEY, next);
  };

  /**
   * 保存作品。
   *
   * 关键约束（上一版在这里出过严重问题）：
   * - 上传阶段已使用 gallery_ 前缀命名，保存时**不再重复下载与上传**，只写元数据，
   *   因此点击保存是毫秒级完成、弹窗立即关闭。旧版对每张新图执行「下载 → 再压缩 →
   *   再上传 → 删旧文件」，多图时耗时十几秒且没有任何提示，用户以为按钮失效而反复点击，
   *   每次点击又各跑一遍全流程，云端因此堆出上百个重复文件、记录里也残留了指向已删文件的引用。
   * - 用 savingRef 上锁，禁止重复提交与并发写入。
   * - 任何异常都显示在弹窗内并保持弹窗打开，不再静默失败。
   */
  const handleSubmit = async () => {
    if (savingRef.current) return;
    if (uploading) {
      setSaveError('照片还在上传，请稍候再保存');
      return;
    }

    const title = formData.title.trim();
    if (!title) {
      setFormError('请填写作品标题');
      return;
    }
    setFormError('');
    setSaveError('');

    savingRef.current = true;
    setSaving(true);

    try {
      const itemId = selectedItem?.id || newMediaId('item');
      const sourceIds = dedupeIds(formData.imageIds);
      const finalIds: string[] = [];
      const idMap = new Map<string, string>();
      // 常规路径没有任何 await：上传阶段已按 gallery_ 命名，这里只做顺序整理
      const legacyCount = sourceIds.filter((id) => !id.startsWith('gallery_')).length;
      let legacyDone = 0;

      for (const oldId of sourceIds) {
        if (oldId.startsWith('gallery_')) {
          finalIds.push(oldId);
          continue;
        }
        // 兼容路径：仅历史数据（img_ / 旧导入）需要改名，数量极少
        if (legacyCount > 0) setSaveStage(`正在整理照片 ${legacyDone}/${legacyCount}`);
        try {
          const record = await imageManager.getImage(oldId);
          if (!record) {
            finalIds.push(oldId);
          } else {
            const newId = newMediaId(`gallery_${itemId}`);
            const file = new File([record.data], `${newId}.jpg`, { type: record.type || 'image/jpeg' });
            await imageManager.saveImage(file, 'gallery', newId);
            idMap.set(oldId, newId);
            finalIds.push(newId);
            await deleteMediaQuietly(oldId);
          }
        } catch (error) {
          console.error('[Gallery] 图片转存失败', oldId, error);
          finalIds.push(oldId);
        }
        legacyDone += 1;
        setSaveStage(`正在整理照片 ${legacyDone}/${legacyCount}`);
      }

      const mappedCover = (formData.coverId && idMap.get(formData.coverId)) || formData.coverId;
      const coverId = resolveCoverId(finalIds, mappedCover) ?? undefined;

      const newItem: GalleryItem = {
        id: itemId,
        title,
        description: formData.description,
        imageUrls: finalIds,
        coverImageId: coverId,
        category: formData.category,
        story: storyEditor?.getHTML() || '',
        createdAt: selectedItem?.createdAt || new Date().toISOString(),
        likes: selectedItem?.likes,
        comments: selectedItem?.comments,
      };

      const removed = selectedItem
        ? (selectedItem.imageUrls || []).filter((id) => !finalIds.includes(id))
        : [];

      persistItems(selectedItem ? items.map((i) => (i.id === selectedItem.id ? newItem : i)) : [...items, newItem]);

      sessionUploads.current = [];
      // 立即提交，避免用户在 300ms 防抖窗口内刷新导致这次修改丢失
      void storage.flush();
      // 先关窗、再清理文件：界面不必等网络，清理失败也只留下孤儿文件，不影响数据正确性
      closeModal();
      if (removed.length > 0) void deleteMediaBatchQuietly(removed);
    } catch (error) {
      console.error('[Gallery] 保存失败', error);
      setSaveError(error instanceof Error ? error.message : '保存失败，请重试');
    } finally {
      savingRef.current = false;
      setSaving(false);
      setSaveStage('');
    }
  };

  const deleteItem = async (id: string) => {
    const item = items.find((i) => i.id === id);
    persistItems(items.filter((i) => i.id !== id));
    if (selectedItem?.id === id) {
      setShowDetailModal(false);
      setSelectedItem(null);
    }
    // 先让界面完成更新，再清理文件；清理失败只留下孤儿文件，不影响数据正确性
    if (item) await deleteMediaBatchQuietly(item.imageUrls || []);
  };

  /** 从详情页删除单张照片：不关闭弹窗，封面按规则回落 */
  const deletePhoto = async (itemId: string, imageId: string) => {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    const remaining = (item.imageUrls || []).filter((id) => id !== imageId);
    const nextCover = coverAfterRemoval(item.imageUrls || [], item.coverImageId, [imageId]) ?? undefined;
    const updatedItem: GalleryItem = { ...item, imageUrls: remaining, coverImageId: nextCover };

    persistItems(items.map((i) => (i.id === itemId ? updatedItem : i)));
    if (selectedItem?.id === itemId) setSelectedItem(updatedItem);
    setImageUrls((prev) => {
      const next = { ...prev };
      delete next[imageId];
      return next;
    });
    await deleteMediaQuietly(imageId);
  };

  const clearAllPhotos = async (itemId: string) => {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    const ids = item.imageUrls || [];
    const updatedItem: GalleryItem = { ...item, imageUrls: [], coverImageId: undefined };
    persistItems(items.map((i) => (i.id === itemId ? updatedItem : i)));
    if (selectedItem?.id === itemId) setSelectedItem(updatedItem);
    setImageUrls((prev) => {
      const next = { ...prev };
      ids.forEach((id) => delete next[id]);
      return next;
    });
    await deleteMediaBatchQuietly(ids);
  };

  const handleUpdateItem = (updatedItem: GalleryItem) => {
    persistItems(items.map((i) => (i.id === updatedItem.id ? updatedItem : i)));
    if (selectedItem?.id === updatedItem.id) setSelectedItem(updatedItem);
  };

  const openDetail = (item: GalleryItem) => {
    setSelectedItem(item);
    setFormData({
      title: item.title,
      description: item.description,
      imageIds: item.imageUrls || [],
      coverId: resolveCoverId(item.imageUrls, item.coverImageId) || '',
      category: item.category,
      story: item.story || '',
    });
    storyEditor?.commands.setContent(item.story || '');
    setIsEditing(false);
    setFormError('');
    setSaveError('');
    setSaveStage('');
    setShowDetailModal(true);
  };

  const openAdd = () => {
    setSelectedItem(null);
    sessionUploads.current = [];
    setFormData({ title: '', description: '', imageIds: [], coverId: '', category: '摄影', story: '' });
    storyEditor?.commands.setContent('');
    setIsEditing(true);
    setFormError('');
    setSaveError('');
    setSaveStage('');
    setShowAddModal(true);
  };

  const startEdit = () => {
    if (!selectedItem) return;
    sessionUploads.current = [];
    setFormData({
      title: selectedItem.title,
      description: selectedItem.description,
      imageIds: selectedItem.imageUrls || [],
      coverId: resolveCoverId(selectedItem.imageUrls, selectedItem.coverImageId) || '',
      category: selectedItem.category,
      story: selectedItem.story || '',
    });
    storyEditor?.commands.setContent(selectedItem.story || '');
    setFormError('');
    setSaveError('');
    setSaveStage('');
    setIsEditing(true);
  };

  /** 关闭编辑弹窗：本次新上传但未提交的文件要清掉，已提交的已在 sessionUploads 清空 */
  const discardUncommittedUploads = () => {
    const pending = sessionUploads.current;
    sessionUploads.current = [];
    if (pending.length === 0) return;
    const used = new Set<string>();
    items.forEach((i) => (i.imageUrls || []).forEach((id) => used.add(id)));
    // 保存后 items 还是旧的（本轮刚保存的 item 也在这批 pending 中），所以按「是否在记录里」判断会误删。
    // 这里只在用户确实放弃编辑时调用，调用点已区分保存与取消。
    const orphans = pending.filter((id) => !used.has(id));
    if (orphans.length > 0) void deleteMediaBatchQuietly(orphans);
  };

  const closeModal = (options?: { discardUploads?: boolean }) => {
    if (options?.discardUploads) discardUncommittedUploads();
    setShowAddModal(false);
    setShowDetailModal(false);
    setSelectedItem(null);
    setIsEditing(false);
    setFormError('');
    setSaveError('');
    setSaveStage('');
  };

  const saveCategories = (newCategories: string[]) => {
    setCategories(newCategories);
    storage.set(STORAGE_KEYS.GALLERY_CATEGORIES, newCategories);
  };

  const handleAddCategory = () => {
    const name = newCatName.trim();
    if (!name || categories.includes(name)) return;
    saveCategories([...categories, name]);
    setNewCatName('');
  };

  const handleStartEditCat = (cat: string) => {
    setEditingCat(cat);
    setEditCatName(cat);
  };

  const handleSaveEditCat = () => {
    const newName = editCatName.trim();
    if (!newName || !editingCat || newName === editingCat) {
      setEditingCat(null);
      return;
    }
    if (categories.includes(newName)) {
      setEditingCat(null);
      return;
    }
    saveCategories(categories.map((c) => (c === editingCat ? newName : c)));
    persistItems(items.map((item) => (item.category === editingCat ? { ...item, category: newName } : item)));
    if (activeCategory === editingCat) setActiveCategory(newName);
    setEditingCat(null);
  };

  /**
   * 删除分类。
   * 旧实现只从分类列表移除，分类下的作品仍带着这个已不存在的分类名，
   * 既不在任何标签下可见、也无法在筛选器里找到。这里一并把它们归到「未分类」。
   */
  const deleteCategory = (cat: string) => {
    const remaining = categories.filter((c) => c !== cat);
    const finalCategories = remaining.includes('未分类') ? remaining : [...remaining, '未分类'];
    saveCategories(finalCategories);
    persistItems(items.map((item) => (item.category === cat ? { ...item, category: '未分类' } : item)));
    if (activeCategory === cat) setActiveCategory('全部');
    if (editingCat === cat) setEditingCat(null);
  };

  const openImageViewer = (item: GalleryItem, index: number) => {
    const images = getItemUrls(item);
    if (images.length > 0) {
      setViewerImages(images);
      setViewerIndex(Math.min(index, images.length - 1));
      setViewerOpen(true);
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      if (confirm.kind === 'deleteItem') await deleteItem(confirm.itemId);
      else if (confirm.kind === 'deletePhoto') await deletePhoto(confirm.itemId, confirm.imageId);
      else if (confirm.kind === 'clearPhotos') await clearAllPhotos(confirm.itemId);
      else if (confirm.kind === 'deleteCategory') deleteCategory(confirm.category);
    } finally {
      setConfirmBusy(false);
      setConfirm(null);
    }
  };

  const confirmCopy = (() => {
    if (!confirm) return { title: '', message: undefined as React.ReactNode };
    switch (confirm.kind) {
      case 'deleteItem':
        return {
          title: `删除「${confirm.title}」？`,
          message: '这条作品及其全部照片都会被删除，操作不可撤销。',
        };
      case 'deletePhoto':
        return {
          title: `删除第 ${confirm.index + 1} 张照片？`,
          message: '照片会被永久删除。如果它是封面，剩余的第一张会自动成为新封面。',
        };
      case 'clearPhotos':
        return {
          title: `清空全部 ${confirm.count} 张照片？`,
          message: '作品本身会保留，只保留标题与文字内容；照片无法恢复。',
        };
      case 'deleteCategory':
        return {
          title: `删除分类「${confirm.category}」？`,
          message:
            confirm.count > 0
              ? `该分类下有 ${confirm.count} 条作品，删除分类后它们会被归到「未分类」，作品内容不受影响。`
              : '该分类下没有作品。',
        };
    }
  })();

  return (
    <div className="min-h-screen bg-stone-50 px-3 sm:px-6 py-6">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-2xl sm:text-3xl font-bold text-stone-800">作品画廊</h1>
          <button
            onClick={openAdd}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors"
          >
            <Plus size={20} /> 添加作品
          </button>
        </div>

        <div className="flex items-center gap-2 mb-6 flex-wrap">
          <Filter size={18} className="text-stone-500" />
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={`px-4 py-2 rounded-full text-sm transition-colors ${
                activeCategory === cat ? 'bg-indigo-600 text-white' : 'bg-white text-stone-600 hover:bg-stone-100'
              }`}
            >
              {cat}
            </button>
          ))}
          <button
            onClick={() => setShowCategoryManager(true)}
            className="p-2 text-stone-400 hover:text-indigo-600 hover:bg-white rounded-lg transition-colors"
            title="管理分类"
          >
            <Settings size={18} />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredItems.map((item) => {
            const cover = coverOf(item);
            return (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                onClick={() => openDetail(item)}
                className="bg-white rounded-2xl overflow-hidden shadow-sm hover:shadow-lg transition-shadow cursor-pointer"
              >
                <div className="aspect-[4/3] bg-stone-100 relative">
                  {cover.id === null ? (
                    <ImagePlaceholder label="暂无照片" hint="点击进入后添加" />
                  ) : cover.url ? (
                    <img src={cover.url} alt={item.title} className="w-full h-full object-cover" loading="lazy" decoding="async" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-stone-300">
                      <ImageOff size={22} />
                    </div>
                  )}
                  {item.imageUrls && item.imageUrls.length > 1 && (
                    <div className="absolute top-2 right-2 px-2 py-1 bg-black/50 text-white text-xs rounded-full">
                      {item.imageUrls.length} 张
                    </div>
                  )}
                </div>
                <div className="p-4">
                  <div className="flex items-start justify-between">
                    <span className="text-xs text-indigo-600 font-medium">{item.category}</span>
                    <span className="text-xs text-stone-400 ml-2 shrink-0">
                      {new Date(item.createdAt).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })}{' '}
                      {new Date(item.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <h3 className="text-lg font-semibold text-stone-800 mt-1">{item.title}</h3>
                  <p className="text-stone-500 text-sm mt-2 line-clamp-1">{item.description}</p>
                  <ItemInteractions item={item} userName={userName} onUpdate={handleUpdateItem} variant="grid" />
                </div>
              </motion.div>
            );
          })}
        </div>

        {/* ========== 编辑 / 新增 ========== */}
        <AnimatePresence>
          {(showAddModal || (showDetailModal && isEditing)) && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
            >
              <motion.div
                initial={{ scale: 0.96 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.96 }}
                className="bg-white rounded-2xl w-full max-w-[920px] modal-sheet-92 flex flex-col shadow-2xl overflow-hidden"
              >
                {/* 头部 */}
                <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-stone-100 flex items-start justify-between gap-4 shrink-0">
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-semibold text-stone-800">
                      {selectedItem ? '编辑作品' : '添加新作品'}
                    </h2>
                    <p className="mt-1 text-xs text-stone-400 leading-relaxed">
                      上传作品照片并填写标题、分类与故事，所有内容在一个页面内即可完成。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => closeModal({ discardUploads: true })}
                    disabled={saving}
                    className="p-1.5 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 disabled:opacity-50 shrink-0"
                    title="关闭"
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* 主体：左右两栏，桌面端无需滚动即可编辑全部内容 */}
                <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
                  <div className="grid grid-cols-1 md:grid-cols-[minmax(0,340px)_minmax(0,1fr)] gap-5 sm:gap-6">
                    {/* 左栏：作品图片 */}
                    <div className="min-w-0">
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-medium text-stone-500">作品图片</label>
                        <span className="text-[11px] text-stone-400">可留空，仅保存文字</span>
                      </div>
                      <ImageUploader
                        images={formData.imageIds}
                        onChange={(ids) => setFormData((prev) => ({ ...prev, imageIds: ids }))}
                        coverId={formData.coverId}
                        onCoverChange={(id) => setFormData((prev) => ({ ...prev, coverId: id }))}
                        onUploaded={(id) => sessionUploads.current.push(id)}
                        onUploadingChange={setUploading}
                        uploadPrefix="gallery"
                        maxImages={10}
                        gridClassName="grid-cols-3"
                        emptyLabel="还没有作品照片"
                      />
                    </div>

                    {/* 右栏：文字信息 */}
                    <div className="min-w-0 space-y-4">
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-xs font-medium text-stone-500">
                            作品标题 <span className="text-rose-500">*</span>
                          </label>
                          <span className="text-[11px] text-stone-400">{formData.title.length} 字</span>
                        </div>
                        <input
                          type="text"
                          placeholder="给作品起个名字"
                          value={formData.title}
                          onChange={(e) => {
                            setFormData((prev) => ({ ...prev, title: e.target.value }));
                            if (formError) setFormError('');
                          }}
                          className={`w-full h-10 px-3 text-sm border rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 ${
                            formError ? 'border-red-300 bg-red-50/40' : 'border-stone-200'
                          }`}
                        />
                        {formError && <p className="mt-1.5 text-xs text-red-500">{formError}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-stone-500 mb-1.5">作品分类</label>
                        <select
                          value={formData.category}
                          onChange={(e) => setFormData((prev) => ({ ...prev, category: e.target.value }))}
                          className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                        >
                          {categories
                            .filter((c) => c !== '全部')
                            .map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-xs font-medium text-stone-500">简短描述</label>
                          <span className="text-[11px] text-stone-400">显示在作品卡片上</span>
                        </div>
                        <textarea
                          placeholder="用一两句话介绍这个作品…"
                          value={formData.description}
                          onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
                          className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm h-[72px] resize-none outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-xs font-medium text-stone-500">作品故事</label>
                          <span className="text-[11px] text-stone-400">选填，记录背后的故事</span>
                        </div>
                        <div className="border border-stone-200 rounded-xl p-3 min-h-[170px] max-h-[280px] overflow-y-auto prose prose-sm max-w-none focus-within:ring-2 focus-within:ring-indigo-500 bg-white [&_.ProseMirror]:min-h-[170px]">
                          <EditorContent editor={storyEditor} />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 底部 */}
                <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-t border-stone-100 bg-stone-50/50 shrink-0">
                  {(saveError || saveStage) && (
                    <div
                      className={`mb-2.5 flex items-start gap-2 px-3 py-2 rounded-lg text-xs ${
                        saveError ? 'bg-red-50 text-red-600' : 'bg-indigo-50 text-indigo-600'
                      }`}
                    >
                      {saveError ? <AlertCircle size={14} className="mt-0.5 shrink-0" /> : <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" />}
                      <span className="flex-1">{saveError || saveStage}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2.5">
                    <span className="mr-auto text-[11.5px] text-stone-400 hidden sm:inline">
                      保存后展示在「作品画廊」对应分类下
                    </span>
                    <button
                      type="button"
                      onClick={() => closeModal({ discardUploads: true })}
                      disabled={saving}
                      className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 rounded-xl border border-stone-200 text-stone-600 text-sm hover:bg-stone-50 disabled:opacity-50 transition-colors"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={handleSubmit}
                      disabled={saving || uploading}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                    >
                      {saving ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          {saveStage ? '整理中…' : '保存中…'}
                        </>
                      ) : uploading ? (
                        '照片上传中…'
                      ) : (
                        '保存'
                      )}
                    </button>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ========== 详情 ========== */}
        <AnimatePresence>
          {showDetailModal && selectedItem && !isEditing && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
            >
              <motion.div
                initial={{ scale: 0.9 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.9 }}
                className="bg-white rounded-2xl p-4 sm:p-6 w-full max-w-3xl modal-sheet-90 overflow-y-auto"
              >
                <div className="flex items-center justify-between mb-4">
                  <span className="text-sm text-indigo-600 font-medium">{selectedItem.category}</span>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setConfirm({ kind: 'deleteItem', itemId: selectedItem.id, title: selectedItem.title })}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                      title="删除整条作品"
                    >
                      <Trash2 size={18} />
                    </button>
                    <button onClick={() => closeModal()} className="p-2 hover:bg-stone-100 rounded-lg">
                      <X size={20} />
                    </button>
                  </div>
                </div>

                {/* 照片区：数量为 0 时给出占位与添加入口 */}
                <div className="mb-5">
                  {(selectedItem.imageUrls || []).length === 0 ? (
                    <div className="rounded-xl overflow-hidden aspect-[4/3] bg-stone-50">
                      <ImagePlaceholder
                        variant="detail"
                        onClick={startEdit}
                        label="这条作品还没有照片"
                        hint="点击编辑并添加照片"
                      />
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs text-stone-500 flex items-center gap-1">
                          <Layers size={13} />
                          共 {(selectedItem.imageUrls || []).length} 张 · 封面为第{' '}
                          {(selectedItem.imageUrls || []).indexOf(
                            resolveCoverId(selectedItem.imageUrls, selectedItem.coverImageId) || ''
                          ) + 1}{' '}
                          张
                        </span>
                        <button
                          onClick={() =>
                            setConfirm({
                              kind: 'clearPhotos',
                              itemId: selectedItem.id,
                              count: (selectedItem.imageUrls || []).length,
                            })
                          }
                          className="text-xs text-red-500 hover:text-red-600 px-2 py-1 rounded-md hover:bg-red-50"
                        >
                          清空照片
                        </button>
                      </div>

                      <div
                        className={
                          (selectedItem.imageUrls || []).length === 1
                            ? 'relative'
                            : 'grid grid-cols-2 gap-2'
                        }
                      >
                        {(selectedItem.imageUrls || []).map((imageId, index) => {
                          const isCover =
                            resolveCoverId(selectedItem.imageUrls, selectedItem.coverImageId) === imageId;
                          // 单图展示位较大，用原图；多图网格只用缩略图
                          const isSingle = (selectedItem.imageUrls || []).length === 1;
                          const url = isSingle
                            ? imageUrls[imageId] || displayUrls[imageId]
                            : displayUrls[imageId] || imageUrls[imageId];
                          return (
                            <div key={imageId} className="relative group rounded-xl overflow-hidden bg-stone-100">
                              {url ? (
                                <img
                                  src={url}
                                  alt={`${selectedItem.title} - ${index + 1}`}
                                  className="w-full aspect-[4/3] object-cover cursor-zoom-in"
                                  onClick={() => openImageViewer(selectedItem, index)}
                                />
                              ) : (
                                <div
                                  className="w-full aspect-[4/3] flex items-center justify-center text-stone-300"
                                >
                                  <ImageOff size={20} />
                                </div>
                              )}

                              {isCover && (
                                <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 text-[10px] bg-indigo-600 text-white rounded-full">
                                  封面
                                </span>
                              )}

                              <div className="absolute top-1.5 right-1.5 flex gap-1.5">
                                {!isCover && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const updated: GalleryItem = { ...selectedItem, coverImageId: imageId };
                                      handleUpdateItem(updated);
                                    }}
                                    className="p-1.5 rounded-full bg-stone-900/60 text-white hover:bg-indigo-600 transition-colors"
                                    title="设为封面"
                                  >
                                    <Star size={13} />
                                  </button>
                                )}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirm({
                                      kind: 'deletePhoto',
                                      itemId: selectedItem.id,
                                      imageId,
                                      index,
                                    });
                                  }}
                                  className="p-1.5 rounded-full bg-stone-900/60 text-white hover:bg-red-500 transition-colors"
                                  title="删除这张照片"
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>

                <h2 className="text-2xl font-bold text-stone-800 mb-2">{selectedItem.title}</h2>
                <p className="text-stone-600 mb-4">{selectedItem.description}</p>

                {selectedItem.story && (
                  <div className="bg-stone-50 rounded-xl p-4">
                    <h3 className="font-medium text-stone-800 mb-2">作品故事</h3>
                    <div
                      className="prose prose-sm max-w-none text-stone-600"
                      dangerouslySetInnerHTML={{ __html: selectedItem.story }}
                    />
                  </div>
                )}

                <div className="mt-4 border-t border-stone-100 pt-4 flex items-center gap-3">
                  <button
                    onClick={startEdit}
                    className="px-3 py-2 text-sm border border-stone-200 rounded-lg hover:bg-stone-50 flex items-center gap-1.5"
                  >
                    <Edit2 size={15} /> 编辑
                  </button>
                  <div className="flex-1">
                    <ItemInteractions
                      item={selectedItem}
                      userName={userName}
                      onUpdate={handleUpdateItem}
                      variant="detail"
                    />
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <ImageViewer
          images={viewerImages}
          initialIndex={viewerIndex}
          isOpen={viewerOpen}
          onClose={() => setViewerOpen(false)}
        />

        {/* ========== 分类管理 ========== */}
        <AnimatePresence>
          {showCategoryManager && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
              onClick={() => {
                setShowCategoryManager(false);
                setEditingCat(null);
                setNewCatName('');
              }}
            >
              <motion.div
                initial={{ scale: 0.9 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.9 }}
                className="bg-white rounded-2xl p-4 sm:p-6 w-full max-w-md modal-sheet-90 overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xl font-bold text-stone-800">管理分类标签</h2>
                  <button
                    onClick={() => {
                      setShowCategoryManager(false);
                      setEditingCat(null);
                      setNewCatName('');
                    }}
                    className="p-2 hover:bg-stone-100 rounded-lg"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="space-y-3 mb-4 max-h-64 overflow-y-auto">
                  {categories
                    .filter((c) => c !== '全部')
                    .map((cat) => (
                      <div key={cat} className="flex items-center gap-2">
                        {editingCat === cat ? (
                          <>
                            <input
                              type="text"
                              value={editCatName}
                              onChange={(e) => setEditCatName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveEditCat();
                                if (e.key === 'Escape') setEditingCat(null);
                              }}
                              className="flex-1 px-3 py-2 border border-indigo-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
                              autoFocus
                            />
                            <button
                              onClick={handleSaveEditCat}
                              className="p-1.5 text-green-600 hover:bg-green-50 rounded-lg"
                              title="保存"
                            >
                              <Edit2 size={16} />
                            </button>
                            <button onClick={() => setEditingCat(null)} className="p-1.5 text-stone-400 hover:bg-stone-100 rounded-lg">
                              <X size={16} />
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="flex-1 px-3 py-2 bg-stone-50 rounded-lg text-sm text-stone-700">{cat}</span>
                            <button
                              onClick={() => handleStartEditCat(cat)}
                              className="p-1.5 text-stone-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg"
                              title="编辑"
                            >
                              <Edit2 size={16} />
                            </button>
                            <button
                              onClick={() =>
                                setConfirm({
                                  kind: 'deleteCategory',
                                  category: cat,
                                  count: items.filter((i) => i.category === cat).length,
                                })
                              }
                              className="p-1.5 text-stone-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                              title="删除"
                            >
                              <Trash2 size={16} />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                  {categories.filter((c) => c !== '全部').length === 0 && (
                    <p className="text-sm text-stone-400 text-center py-4">暂无分类标签</p>
                  )}
                </div>

                <div className="flex items-center gap-2 border-t border-stone-100 pt-4">
                  <input
                    type="text"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddCategory();
                    }}
                    placeholder="输入新分类名称"
                    className="flex-1 px-4 py-2 border border-stone-200 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
                  />
                  <button
                    onClick={handleAddCategory}
                    disabled={!newCatName.trim()}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                  >
                    添加
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <ConfirmDialog
          open={confirm !== null}
          title={confirmCopy.title}
          message={confirmCopy.message}
          busy={confirmBusy}
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      </div>
    </div>
  );
}
