import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Search, Package, Calendar, DollarSign, FileText, Trash2, Edit2, Download, X, Image as ImageIcon, Link as LinkIcon, Loader2, Archive, Filter, Settings, Star, AlertCircle } from 'lucide-react';
import { InventoryItem } from '../types';
import { storage } from '../utils/storage';
import { STORAGE_KEYS } from '../types';
import { imageManager } from '../utils/imageManager';
import { ImageUploader } from '../components/ImageUploader';
import { ImageViewer } from '../components/ImageViewer';
import { ImagePlaceholder } from '../components/ImagePlaceholder';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  coverAfterRemoval,
  dedupeIds,
  deleteMediaBatchQuietly,
  deleteMediaQuietly,
  newMediaId,
  resolveCoverId,
} from '../utils/media';
import { format, differenceInDays, parseISO } from 'date-fns';

const STORAGE_KEY = STORAGE_KEYS.INVENTORY;
const TAG_COLOR_KEY = 'personal_space_inventory_tag_colors';

const THEME_COLORS = [
  { name: '琥珀', bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', dot: 'bg-amber-400' },
  { name: '玫瑰', bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200', dot: 'bg-rose-400' },
  { name: '天空', bg: 'bg-sky-50', text: 'text-sky-700', border: 'border-sky-200', dot: 'bg-sky-400' },
  { name: '翠绿', bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200', dot: 'bg-emerald-400' },
  { name: '紫罗兰', bg: 'bg-violet-50', text: 'text-violet-700', border: 'border-violet-200', dot: 'bg-violet-400' },
  { name: '橘橙', bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200', dot: 'bg-orange-400' },
  { name: '青蓝', bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-teal-200', dot: 'bg-teal-400' },
  { name: '粉红', bg: 'bg-pink-50', text: 'text-pink-700', border: 'border-pink-200', dot: 'bg-pink-400' },
];

type CostViewMode = 'daily' | 'weekly' | 'monthly' | 'yearly';

const viewModeLabels: Record<CostViewMode, { short: string; full: string }> = {
  daily: { short: '日均', full: '日均成本' },
  weekly: { short: '周均', full: '周均成本' },
  monthly: { short: '月均', full: '月均成本' },
  yearly: { short: '年均', full: '年均成本' },
};

export default function Inventory() {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [editTagName, setEditTagName] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showDetail, setShowDetail] = useState<InventoryItem | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [manualType, setManualType] = useState<'link' | 'image'>('link');
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  /** 缩略图地址：卡片与网格使用，原图地址保留给大图查看 */
  const [displayUrls, setDisplayUrls] = useState<Record<string, string>>({});
  const [manualImageUrl, setManualImageUrl] = useState<string>('');
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerImages, setViewerImages] = useState<string[]>([]);
  const [tagColors, setTagColors] = useState<Record<string, number>>(() => {
    return storage.get<Record<string, number>>(TAG_COLOR_KEY) ?? {};
  });
  const [formData, setFormData] = useState({
    name: '',
    category: '',
    purchaseDate: '',
    retireDate: '',
    cost: '',
    costViewMode: 'daily' as CostViewMode,
    notes: '',
    manualUrl: '',
    manualImageId: '',
    imageIds: [] as string[],
    coverId: ''
  });
  /** 待确认的删除动作 */
  const [confirm, setConfirm] = useState<
    | { kind: 'deleteItem'; id: string; name: string }
    | { kind: 'deletePhoto'; itemId: string; imageId: string; index: number }
    | { kind: 'clearPhotos'; itemId: string; count: number }
    | { kind: 'deleteTag'; tag: string; count: number }
    | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  /** 保存流程状态：按钮显式反馈 + 提交锁，避免连点造成并发写入与重复上传 */
  const [saving, setSaving] = useState(false);
  const [saveStage, setSaveStage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [uploading, setUploading] = useState(false);
  const savingRef = useRef(false);
  /**
   * 本次编辑会话内新上传、尚未提交的文件。
   * 取消编辑时要删掉，否则它们会永久留在云存储里成为孤儿（旧实现有这个问题）。
   */
  const sessionUploads = useRef<string[]>([]);
  /** 编辑时被用户移除、但还没提交的说明书图，保存成功后才真正删除 */
  const droppedManualId = useRef<string | null>(null);

  useEffect(() => {
    const saved = storage.get<InventoryItem[]>(STORAGE_KEY);
    if (saved) setItems(saved);
  }, []);

  useEffect(() => {
    if (showModal || showDetail || showTagManager || viewerOpen) document.body.style.overflow = 'hidden';
    else document.body.style.overflow = '';
    return () => { document.body.style.overflow = ''; };
  }, [showModal, showDetail, showTagManager, viewerOpen]);

  useEffect(() => {
    const loadImageUrls = async () => {
      const allImageIds = new Set<string>();
      items.forEach(item => {
        item.imageUrls?.forEach(id => allImageIds.add(id));
        if (item.manualImageId) allImageIds.add(item.manualImageId);
      });

      // 并发签发，原来是逐张 await 的串行循环：N 张图就是 N 次往返，列表越满首屏越慢
      const entries = await Promise.all(
        Array.from(allImageIds).map(async (imageId) => {
          try {
            const [full, display] = await Promise.all([
              imageManager.getImageUrl(imageId),
              imageManager.getDisplayUrl(imageId),
            ]);
            return [imageId, full || '', display || full || ''] as const;
          } catch {
            return [imageId, '', ''] as const;
          }
        })
      );

      const fullMap: Record<string, string> = {};
      const displayMap: Record<string, string> = {};
      entries.forEach(([id, full, display]) => {
        fullMap[id] = full;
        displayMap[id] = display || full;
      });
      setImageUrls(fullMap);
      setDisplayUrls(displayMap);
    };
    loadImageUrls();
  }, [items]);

  useEffect(() => {
    const loadManualImage = async () => {
      if (showDetail?.manualImageId) {
        try {
          const url = await imageManager.getImageUrl(showDetail.manualImageId);
          setManualImageUrl(url || '');
        } catch {
          setManualImageUrl('');
        }
      } else {
        setManualImageUrl('');
      }
    };
    loadManualImage();
  }, [showDetail]);

  const saveItems = (newItems: InventoryItem[]) => {
    setItems(newItems);
    storage.set(STORAGE_KEY, newItems);
  };

  const calculateAverageCost = (cost: number, purchaseDate: string, retireDate?: string, mode: CostViewMode = 'daily') => {
    const endDate = retireDate ? parseISO(retireDate) : new Date();
    const days = differenceInDays(endDate, parseISO(purchaseDate));
    if (days <= 0) return cost.toFixed(2);
    switch (mode) {
      case 'weekly':
        return (cost / (days / 7)).toFixed(2);
      case 'monthly':
        return (cost / (days / 30.4375)).toFixed(2);
      case 'yearly':
        return (cost / (days / 365.25)).toFixed(2);
      case 'daily':
      default:
        return (cost / days).toFixed(2);
    }
  };

  const viewModeLabels: Record<CostViewMode, { short: string; full: string }> = {
    daily: { short: '日均', full: '日均成本' },
    weekly: { short: '周均', full: '周均成本' },
    monthly: { short: '月均', full: '月均成本' },
    yearly: { short: '年均', full: '年均成本' },
  };

  const resetForm = () => {
    setFormData({
      name: '',
      category: '',
      purchaseDate: '',
      retireDate: '',
      cost: '',
      costViewMode: 'daily',
      notes: '',
      manualUrl: '',
      manualImageId: '',
      imageIds: [],
      coverId: ''
    });
    setManualType('link');
    setEditingItem(null);
  };

  /**
   * 保存台账条目。
   * 关键修复：
   * 1. 图片转存用唯一 ID，不再按数组下标命名——旧实现删掉中间一张再添加，
   *    新图会拿到已被占用的 ID 并把原图覆盖掉。
   * 2. 封面独立记录，删除封面后由保存逻辑回落，而不是靠"永远取第 0 张"。
   * 3. 说明书的「链接 / 图片」互斥：切回链接模式时原图会被正确释放，不会留下无权引用的文件。
   * 4. 允许 0 张照片（台账照片本就是可选的）。
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    if (uploading) {
      setSaveError('照片还在上传，请稍候再保存');
      return;
    }
    if (!formData.name.trim()) {
      setSaveError('请填写物品名称');
      return;
    }
    setSaveError('');

    savingRef.current = true;
    setSaving(true);

    try {
      const itemId = editingItem?.id || newMediaId('item');
      const sourceIds = dedupeIds(formData.imageIds);
      const finalImageIds: string[] = [];
      const idMap = new Map<string, string>();
      // 常规路径零网络请求：上传即按 inventory_ 命名，保存只写元数据
      const legacyCount = sourceIds.filter((id) => !id.startsWith('inventory_')).length;
      let legacyDone = 0;

      for (const oldId of sourceIds) {
        if (oldId.startsWith('inventory_')) {
          finalImageIds.push(oldId);
          continue;
        }
        if (legacyCount > 0) setSaveStage(`正在整理照片 ${legacyDone}/${legacyCount}`);
        try {
          const record = await imageManager.getImage(oldId);
          if (!record) {
            finalImageIds.push(oldId);
          } else {
            const newId = newMediaId(`inventory_${itemId}`);
            const file = new File([record.data], `${newId}.jpg`, { type: record.type || 'image/jpeg' });
            await imageManager.saveImage(file, 'inventory', newId, { maxWidth: 1200, maxHeight: 1200 });
            idMap.set(oldId, newId);
            finalImageIds.push(newId);
            await deleteMediaQuietly(oldId);
          }
        } catch (error) {
          console.error('[Inventory] 图片转存失败', oldId, error);
          finalImageIds.push(oldId);
        }
        legacyDone += 1;
        setSaveStage(`正在整理照片 ${legacyDone}/${legacyCount}`);
      }

      // 说明书图：仅在图片模式下保留；上传时就已按 manual_ 命名，无需改名
      const finalManualImageId = manualType === 'image' ? formData.manualImageId : '';

      const mappedCover = (formData.coverId && idMap.get(formData.coverId)) || formData.coverId;
      const coverId = resolveCoverId(finalImageIds, mappedCover) ?? undefined;

      const newItem: InventoryItem = {
        id: itemId,
        name: formData.name.trim(),
        category: formData.category,
        purchaseDate: formData.purchaseDate,
        retireDate: formData.retireDate || undefined,
        cost: parseFloat(formData.cost) || 0,
        costViewMode: formData.costViewMode,
        notes: formData.notes,
        manualUrl: manualType === 'link' ? formData.manualUrl : undefined,
        manualImageId: finalManualImageId || undefined,
        imageUrls: finalImageIds,
        coverImageId: coverId,
        createdAt: editingItem?.createdAt || new Date().toISOString()
      };

      const removedImages = editingItem
        ? (editingItem.imageUrls || []).filter((id) => !finalImageIds.includes(id))
        : [];
      const removedManual =
        editingItem?.manualImageId && editingItem.manualImageId !== finalManualImageId
          ? editingItem.manualImageId
          : null;

      saveItems(editingItem ? items.map((i) => (i.id === editingItem.id ? newItem : i)) : [...items, newItem]);

      sessionUploads.current = [];
      droppedManualId.current = null;
      void storage.flush();
      setShowModal(false);
      resetForm();

      // 界面先关闭，文件清理放到后台；失败只留孤儿文件，不影响数据正确性
      if (removedImages.length > 0) void deleteMediaBatchQuietly(removedImages);
      if (removedManual) void deleteMediaQuietly(removedManual);
    } catch (error) {
      console.error('[Inventory] 保存失败', error);
      setSaveError(error instanceof Error ? error.message : '保存失败，请重试');
    } finally {
      savingRef.current = false;
      setSaving(false);
      setSaveStage('');
    }
  };

  /** 删除整条台账（调用点已加二次确认） */
  const handleDelete = async (id: string) => {
    const item = items.find((i) => i.id === id);
    saveItems(items.filter((i) => i.id !== id));
    if (showDetail?.id === id) setShowDetail(null);

    if (item) {
      await deleteMediaBatchQuietly(item.imageUrls || []);
      if (item.manualImageId) await deleteMediaQuietly(item.manualImageId);
    }
  };

  /** 详情页删除单张照片：不关闭弹窗，封面按规则回落 */
  const deletePhoto = async (itemId: string, imageId: string) => {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    const remaining = (item.imageUrls || []).filter((id) => id !== imageId);
    const nextCover = coverAfterRemoval(item.imageUrls || [], item.coverImageId, [imageId]) ?? undefined;
    const updated: InventoryItem = { ...item, imageUrls: remaining, coverImageId: nextCover };

    saveItems(items.map((i) => (i.id === itemId ? updated : i)));
    if (showDetail?.id === itemId) setShowDetail(updated);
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
    const updated: InventoryItem = { ...item, imageUrls: [], coverImageId: undefined };
    saveItems(items.map((i) => (i.id === itemId ? updated : i)));
    if (showDetail?.id === itemId) setShowDetail(updated);
    setImageUrls((prev) => {
      const next = { ...prev };
      ids.forEach((id) => delete next[id]);
      return next;
    });
    await deleteMediaBatchQuietly(ids);
  };

  /** 把某张图设为封面（详情页星标） */
  const setCover = (itemId: string, imageId: string) => {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    const updated: InventoryItem = { ...item, coverImageId: imageId };
    saveItems(items.map((i) => (i.id === itemId ? updated : i)));
    if (showDetail?.id === itemId) setShowDetail(updated);
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      if (confirm.kind === 'deleteItem') await handleDelete(confirm.id);
      else if (confirm.kind === 'deletePhoto') await deletePhoto(confirm.itemId, confirm.imageId);
      else if (confirm.kind === 'clearPhotos') await clearAllPhotos(confirm.itemId);
      else if (confirm.kind === 'deleteTag') deleteTag(confirm.tag);
    } finally {
      setConfirmBusy(false);
      setConfirm(null);
    }
  };

  /** 删除分类标签：把该分类下的条目归为空分类，避免留下无法筛选的孤立值 */
  const deleteTag = (tag: string) => {
    saveItems(items.map((i) => (i.category === tag ? { ...i, category: '' } : i)));
    const nextColors = { ...tagColors };
    delete nextColors[tag];
    setTagColors(nextColors);
    storage.set(TAG_COLOR_KEY, nextColors);
    if (categoryFilter === tag) setCategoryFilter('');
    if (editingTag === tag) setEditingTag(null);
  };

  const discardSessionUploads = () => {
    const pending = sessionUploads.current;
    sessionUploads.current = [];
    if (pending.length === 0) return;
    const used = new Set<string>();
    items.forEach((i) => (i.imageUrls || []).forEach((id) => used.add(id)));
    const orphans = pending.filter((id) => !used.has(id));
    if (orphans.length > 0) void deleteMediaBatchQuietly(orphans);
  };

  /** 表单取消：丢弃本次新上传、并保留原说明书图（不删文件） */
  const cancelForm = () => {
    discardSessionUploads();
    droppedManualId.current = null;
    setSaveError('');
    setSaveStage('');
    setShowModal(false);
    resetForm();
  };

  const openEdit = (item: InventoryItem) => {
    setEditingItem(item);
    sessionUploads.current = [];
    droppedManualId.current = null;
    setFormData({
      name: item.name,
      category: item.category,
      purchaseDate: item.purchaseDate,
      retireDate: item.retireDate || '',
      cost: item.cost.toString(),
      costViewMode: item.costViewMode || 'daily',
      notes: item.notes || '',
      manualUrl: item.manualUrl || '',
      manualImageId: item.manualImageId || '',
      imageIds: item.imageUrls || [],
      coverId: resolveCoverId(item.imageUrls, item.coverImageId) || ''
    });
    setManualType(item.manualImageId ? 'image' : 'link');
    setSaveError('');
    setSaveStage('');
    setShowModal(true);
  };

  const openAdd = () => {
    resetForm();
    sessionUploads.current = [];
    setSaveError('');
    setSaveStage('');
    setShowModal(true);
  };

  const handleExport = () => {
    const csv = storage.exportToCSV(items);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inventory_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    a.click();
  };

  const filteredItems = items
    .filter(item => {
      const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                           item.category.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesCategory = !categoryFilter || item.category === categoryFilter;
      return matchesSearch && matchesCategory;
    })
    .sort((a, b) => {
      if (a.retireDate && !b.retireDate) return 1;
      if (!a.retireDate && b.retireDate) return -1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  const categories = Array.from(new Set(items.map(i => i.category))).sort((a, b) => {
    if (a === '已退役') return 1;
    if (b === '已退役') return -1;
    return 0; // keep natural order
  });

  // Auto-assign colors to new tags
  const getTagColor = (tag: string) => {
    if (!tag) return null;
    if (tagColors[tag] !== undefined) return THEME_COLORS[tagColors[tag]];
    // Assign new color
    const usedColors = new Set(Object.values(tagColors));
    const available = THEME_COLORS.map((_, i) => i).filter(i => !usedColors.has(i));
    const picked = available.length > 0 ? available[0] : Math.floor(Math.random() * THEME_COLORS.length);
    const newMap = { ...tagColors, [tag]: picked };
    setTagColors(newMap);
    storage.set(TAG_COLOR_KEY, newMap);
    return THEME_COLORS[picked];
  };

  const getTagColorOnly = (tag: string) => {
    if (!tag || tagColors[tag] === undefined) return null;
    return THEME_COLORS[tagColors[tag]];
  };

  /** 精确封面：显式字段优先，其次第一张；都没有时返回 null，由占位图接管 */
  const coverOf = (item: InventoryItem): { id: string | null; url: string } => {
    const id = resolveCoverId(item.imageUrls, item.coverImageId);
    if (!id) return { id: null, url: '' };
    return { id, url: displayUrls[id] || imageUrls[id] || '' };
  };

  const getItemImages = (item: InventoryItem): string[] => {
    if (!item.imageUrls) return [];
    return item.imageUrls.map(id => imageUrls[id]).filter(Boolean);
  };

  const openImageViewer = (item: InventoryItem, index: number) => {
    const images = getItemImages(item);
    if (images.length > 0) {
      setViewerImages(images);
      setViewerIndex(index);
      setViewerOpen(true);
    }
  };

  const openManualViewer = () => {
    if (manualImageUrl) {
      setViewerImages([manualImageUrl]);
      setViewerIndex(0);
      setViewerOpen(true);
    }
  };

  const handleManualImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    const itemId = editingItem?.id || 'new';
    const customId = newMediaId(`manual_${itemId}`);

    try {
      const imageId = await imageManager.saveImage(file, 'manual', customId, { maxWidth: 1200, maxHeight: 1200 });
      // 换图时旧图只标记待删，等保存成功后再清理，取消编辑不会误删
      if (formData.manualImageId) droppedManualId.current = formData.manualImageId;
      // 新图的签名 URL 要立刻塞进缓存，否则表单里的缩略图取不到地址、一直转圈
      const url = await imageManager.getImageUrl(imageId);
      if (url) setImageUrls(prev => ({ ...prev, [imageId]: url }));
      setFormData(prev => ({ ...prev, manualImageId: imageId }));
    } catch (error) {
      console.error('Failed to upload manual image:', error);
    }
  };

  /**
   * 移除说明书图。
   * 只清空表单引用，不在这里删文件——用户可能只是换一张或直接取消编辑，
   * 旧实现立即删云文件，取消后原条目仍引用它，再打开就是破图。
   */
  const removeManualImage = () => {
    if (formData.manualImageId) droppedManualId.current = formData.manualImageId;
    setFormData(prev => ({ ...prev, manualImageId: '' }));
  };

  return (
    <div className="min-h-screen bg-stone-50 px-3 sm:px-6 py-6">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold text-stone-800 flex items-center gap-3">
              <Package className="w-8 h-8 text-indigo-600" />
              物品台账
            </h1>
            <p className="text-stone-500 mt-1">管理您的物品，追踪每日均摊成本</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => { setShowSearch(!showSearch); if (showSearch) setSearchTerm(''); }} className={`p-2 rounded-lg transition ${showSearch ? 'bg-indigo-100 text-indigo-600' : 'text-stone-400 hover:text-stone-600 hover:bg-stone-100'}`}>
              <Search size={18} />
            </button>
            <button onClick={handleExport} className="flex items-center gap-2 px-3 py-2 bg-white border border-stone-200 rounded-lg hover:bg-stone-50 transition-colors text-sm">
              <Download size={16} /> 导出
            </button>
            <button onClick={openAdd} className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors">
              <Plus size={18} /> 添加物品
            </button>
          </div>
        </div>

        {/* Hidden search bar */}
        <AnimatePresence>
          {showSearch && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden mb-4">
              <input type="text" placeholder="搜索物品..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
                className="w-full px-4 py-2.5 bg-white border border-stone-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-sm" autoFocus />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Tag Filter Buttons */}
        <div className="flex items-center gap-2 mb-6 flex-wrap">
          <button onClick={() => setCategoryFilter('')} className={`px-4 py-2 rounded-full text-sm transition-colors ${!categoryFilter ? 'bg-indigo-600 text-white' : 'bg-white text-stone-600 hover:bg-stone-100'}`}>全部</button>
          {categories.map(cat => {
            const tc = getTagColorOnly(cat) || THEME_COLORS[0];
            return (
              <button key={cat} onClick={() => setCategoryFilter(cat)}
                className={`px-4 py-2 rounded-full text-sm transition-colors ${categoryFilter === cat ? 'bg-indigo-600 text-white' : `bg-white text-stone-600 hover:bg-stone-100`}`}>{cat}</button>
            );
          })}
          <button onClick={() => setShowTagManager(true)} className="p-2 text-stone-400 hover:text-indigo-600 hover:bg-white rounded-lg transition-colors ml-1"><Settings size={18} /></button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredItems.map(item => {
            const cover = coverOf(item);
            return (
            <motion.div key={item.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
              className="bg-white rounded-2xl p-5 shadow-sm border border-stone-100 hover:shadow-md cursor-pointer transition-shadow"
              onClick={() => setShowDetail(item)}>
              <div className="w-full aspect-[4/3] bg-stone-100 rounded-xl mb-4 overflow-hidden relative">
                {cover.id === null ? (
                  <ImagePlaceholder label="暂无照片" hint="点击进入后添加" />
                ) : cover.url ? (
                  <img src={cover.url} alt={item.name} className="w-full h-full object-cover" loading="lazy" decoding="async" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-stone-300">
                    <ImageIcon className="w-8 h-8" />
                  </div>
                )}
                <span className={`absolute top-2 left-2 px-2 py-1 text-xs rounded-full backdrop-blur-sm ${(getTagColorOnly(item.category) || THEME_COLORS[0]).bg} ${(getTagColorOnly(item.category) || THEME_COLORS[0]).text}`}>{item.category || '未分类'}</span>
                {item.imageUrls && item.imageUrls.length > 1 && (
                  <div className="absolute top-2 right-2 px-2 py-1 bg-black/50 text-white text-xs rounded-full">
                    {item.imageUrls.length} 张
                  </div>
                )}
              </div>
              <div className="flex items-start justify-between mb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-lg text-stone-800">{item.name}</h3>
                    {item.retireDate && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-50 text-amber-600 text-xs rounded-full">
                        <Archive className="w-3 h-3" /> 已退役
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex gap-1" onClick={e => e.stopPropagation()}>
                  <button onClick={() => openEdit(item)} className="p-2 text-stone-400 hover:text-indigo-600 transition-colors"><Edit2 className="w-4 h-4" /></button>
                  <button
                    onClick={() => setConfirm({ kind: 'deleteItem', id: item.id, name: item.name })}
                    className="p-2 text-stone-400 hover:text-red-600 transition-colors"
                    title="删除这条台账"
                  ><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
              <div className="space-y-2 text-sm">
                <div className="flex items-center gap-2 text-stone-600"><Calendar className="w-4 h-4" />购买: {format(parseISO(item.purchaseDate), 'yyyy年MM月dd日')}</div>
                {item.retireDate && (
                  <div className="flex items-center gap-2 text-amber-600"><Archive className="w-4 h-4" />退役: {format(parseISO(item.retireDate), 'yyyy年MM月dd日')}</div>
                )}
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-stone-600"><DollarSign className="w-4 h-4" />¥{item.cost.toFixed(2)}</span>
                  <span className="text-indigo-600 font-medium">{viewModeLabels[item.costViewMode || 'daily'].short}: ¥{calculateAverageCost(item.cost, item.purchaseDate, item.retireDate, item.costViewMode || 'daily')}</span>
                </div>
              </div>
            </motion.div>
            );
          })}
        </div>

        <AnimatePresence>
          {showDetail && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowDetail(null)}>
              <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }}
                className="bg-white rounded-2xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xl font-bold">{showDetail.name}</h2>
                  <button onClick={() => setShowDetail(null)} className="p-2 hover:bg-stone-100 rounded-lg"><X className="w-5 h-5" /></button>
                </div>

                {(showDetail.imageUrls || []).length === 0 ? (
                  <div className="mb-6 rounded-xl overflow-hidden h-48 bg-stone-50">
                    <ImagePlaceholder
                      variant="detail"
                      onClick={() => { setShowDetail(null); openEdit(showDetail); }}
                      label="这条台账还没有照片"
                      hint="点击编辑并添加"
                    />
                  </div>
                ) : (
                  <div className="mb-6">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs text-stone-500">
                        共 {(showDetail.imageUrls || []).length} 张 · 封面为第{' '}
                        {(showDetail.imageUrls || []).indexOf(
                          resolveCoverId(showDetail.imageUrls, showDetail.coverImageId) || ''
                        ) + 1}{' '}
                        张
                      </span>
                      <button
                        onClick={() =>
                          setConfirm({
                            kind: 'clearPhotos',
                            itemId: showDetail.id,
                            count: (showDetail.imageUrls || []).length,
                          })
                        }
                        className="text-xs text-red-500 hover:text-red-600 px-2 py-1 rounded-md hover:bg-red-50"
                      >
                        清空照片
                      </button>
                    </div>

                    <div className={(showDetail.imageUrls || []).length === 1 ? 'relative' : 'grid grid-cols-2 gap-2'}>
                      {(showDetail.imageUrls || []).map((imageId, index) => {
                        const isCover = resolveCoverId(showDetail.imageUrls, showDetail.coverImageId) === imageId;
                        // 单图展示位较大，用原图；多图网格只用缩略图
                        const isSingle = (showDetail.imageUrls || []).length === 1;
                        const url = isSingle
                          ? imageUrls[imageId] || displayUrls[imageId]
                          : displayUrls[imageId] || imageUrls[imageId];
                        const single = (showDetail.imageUrls || []).length === 1;
                        return (
                          <div key={imageId} className="relative rounded-xl overflow-hidden bg-stone-100">
                            {url ? (
                              <img
                                src={url}
                                alt={`${showDetail.name} - ${index + 1}`}
                                className={`w-full object-cover cursor-zoom-in ${single ? 'aspect-[4/3]' : 'aspect-square'}`}
                                onClick={() => openImageViewer(showDetail, index)}
                              />
                            ) : (
                              <div className={`w-full flex items-center justify-center text-stone-300 ${single ? 'aspect-[4/3]' : 'aspect-square'}`}>
                                <ImageIcon className="w-6 h-6" />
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
                                  onClick={(e) => { e.stopPropagation(); setCover(showDetail.id, imageId); }}
                                  className="p-1.5 rounded-full bg-stone-900/60 text-white hover:bg-indigo-600 transition-colors"
                                  title="设为封面"
                                >
                                  <Star size={13} />
                                </button>
                              )}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirm({ kind: 'deletePhoto', itemId: showDetail.id, imageId, index });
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
                  </div>
                )}

                <div className="space-y-3 mb-4">
                  <div className="flex items-center gap-2"><span className="text-stone-500">分类:</span><span className={`px-2 py-1 rounded-full text-sm ${(getTagColorOnly(showDetail.category) || THEME_COLORS[0]).bg} ${(getTagColorOnly(showDetail.category) || THEME_COLORS[0]).text}`}>{showDetail.category}</span></div>
                  {showDetail.retireDate && (
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-1 bg-amber-50 text-amber-600 rounded-full text-sm">
                        <Archive className="w-3 h-3" /> 已退役
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-2"><Calendar className="w-4 h-4 text-stone-400" /><span>购买: {format(parseISO(showDetail.purchaseDate), 'yyyy年MM月dd日')}</span></div>
                  {showDetail.retireDate && (
                    <div className="flex items-center gap-2"><Archive className="w-4 h-4 text-amber-500" /><span>退役: {format(parseISO(showDetail.retireDate), 'yyyy年MM月dd日')}</span></div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2"><DollarSign className="w-4 h-4 text-stone-400" />¥{showDetail.cost.toFixed(2)}</span>
                    <span className="text-indigo-600 font-medium">{viewModeLabels[showDetail.costViewMode || 'daily'].short}: ¥{calculateAverageCost(showDetail.cost, showDetail.purchaseDate, showDetail.retireDate, showDetail.costViewMode || 'daily')}</span>
                  </div>
                  {showDetail.retireDate && (
                    <div className="text-xs text-stone-400 text-right">（按购买至退役计算）</div>
                  )}
                </div>

                {(showDetail.manualUrl || showDetail.manualImageId) && (
                  <div className="mb-4">
                    <span className="text-stone-500 text-sm">说明书:</span>
                    {showDetail.manualImageId ? (
                      <div className="mt-2 border border-stone-200 rounded-lg overflow-hidden cursor-zoom-in" onClick={openManualViewer}>
                        {manualImageUrl ? (
                          <img src={manualImageUrl} alt="说明书" className="w-full h-40 object-contain bg-stone-50 hover:bg-stone-100 transition-colors" />
                        ) : (
                          <div className="w-full h-40 flex items-center justify-center bg-stone-50">
                            <Loader2 className="w-6 h-6 text-stone-400 animate-spin" />
                          </div>
                        )}
                      </div>
                    ) : (
                      <a href={showDetail.manualUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline flex items-center gap-1 mt-1">
                        <FileText className="w-4 h-4" /> 查看说明书
                      </a>
                    )}
                  </div>
                )}

                {showDetail.notes && (
                  <div className="bg-stone-50 rounded-xl p-4">
                    <span className="text-stone-500 text-sm">备注:</span>
                    <p className="text-stone-700 mt-1">{showDetail.notes}</p>
                  </div>
                )}
                <div className="flex gap-3 mt-6">
                  <button onClick={() => { setShowDetail(null); openEdit(showDetail); }} className="flex-1 py-3 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-colors">编辑</button>
                  <button
                    onClick={() => setConfirm({ kind: 'deleteItem', id: showDetail.id, name: showDetail.name })}
                    className="flex-1 py-3 border border-red-200 text-red-600 rounded-xl hover:bg-red-50 transition-colors"
                  >删除</button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showModal && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
              <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }}
                className="bg-white rounded-2xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto">
                <h2 className="text-xl font-bold mb-4">{editingItem ? '编辑物品' : '添加物品'}</h2>
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label className="block text-sm text-stone-600 mb-2">
                      物品照片
                      <span className="ml-1 text-xs font-normal text-stone-400">可留空</span>
                    </label>
                    <ImageUploader
                      images={formData.imageIds}
                      onChange={(ids) => setFormData(prev => ({ ...prev, imageIds: ids }))}
                      coverId={formData.coverId}
                      onCoverChange={(id) => setFormData(prev => ({ ...prev, coverId: id }))}
                      onUploaded={(id) => sessionUploads.current.push(id)}
                      onUploadingChange={setUploading}
                      uploadPrefix="inventory"
                      maxImages={5}
                      maxWidth={1600}
                      maxHeight={1600}
                      emptyLabel="还没有物品照片"
                    />
                  </div>
                  <input type="text" placeholder="物品名称" value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-4 py-3 border border-stone-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none" required />
                  <div>
                    <label className="block text-sm text-stone-600 mb-2">物品分类</label>
                    {categories.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {categories.map(cat => {
                          const tc = getTagColorOnly(cat) || THEME_COLORS[0];
                          return (
                            <button key={cat} type="button" onClick={() => setFormData({ ...formData, category: cat })}
                              className={`px-2.5 py-1 text-[11px] rounded-full border transition-colors ${tc.bg} ${tc.text} ${tc.border} ${formData.category === cat ? 'ring-2 ring-indigo-400' : ''}`}>{cat}</button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-sm text-stone-400">暂无分类标签，请先在页面上方标签管理中新增</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm text-stone-600 mb-2">购买时间与价格</label>
                    <input type="date" value={formData.purchaseDate} onChange={e => setFormData({ ...formData, purchaseDate: e.target.value })}
                      className="w-full px-4 py-3 border border-stone-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none rounded-b-none" required />
                    <input type="number" placeholder="购买价格" value={formData.cost} onChange={e => setFormData({ ...formData, cost: e.target.value })}
                      className="w-full px-4 py-3 border border-t-0 border-stone-200 rounded-xl rounded-t-none focus:ring-2 focus:ring-indigo-500 outline-none" required />
                  </div>
                  <div>
                    <label className="block text-sm text-stone-500 mb-2">费用展示模式</label>
                    <div className="flex bg-stone-100 rounded-lg p-0.5">
                      {(Object.entries(viewModeLabels) as [CostViewMode, { short: string; full: string }][]).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setFormData({ ...formData, costViewMode: mode })}
                          className={`flex-1 px-3 py-2 text-sm rounded-md transition-colors ${
                            formData.costViewMode === mode
                              ? 'bg-white text-indigo-600 shadow-sm font-medium'
                              : 'text-stone-500 hover:text-stone-700'
                          }`}
                        >
                          {label.short}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-stone-600">是否已退役</span>
                      <button type="button" onClick={() => { setFormData({ ...formData, retireDate: formData.retireDate ? '' : (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; })() }); }}
                        className={`relative w-10 h-6 rounded-full transition-colors ${formData.retireDate ? 'bg-amber-500' : 'bg-stone-300'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${formData.retireDate ? 'translate-x-4' : ''}`} />
                      </button>
                    </div>
                    {formData.retireDate && (
                      <div>
                        <label className="block text-sm text-stone-500 mb-1">退役时间</label>
                        <input type="date" value={formData.retireDate} onChange={e => setFormData({ ...formData, retireDate: e.target.value })}
                          className="w-full px-4 py-3 border border-stone-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none" />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm text-stone-600 mb-2">说明书</label>
                    <div className="flex gap-2 mb-2">
                      <button type="button" onClick={() => setManualType('link')} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm ${manualType === 'link' ? 'bg-indigo-100 text-indigo-600' : 'bg-stone-100'}`}>
                        <LinkIcon className="w-4 h-4" /> 链接
                      </button>
                      <button type="button" onClick={() => setManualType('image')} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm ${manualType === 'image' ? 'bg-indigo-100 text-indigo-600' : 'bg-stone-100'}`}>
                        <ImageIcon className="w-4 h-4" /> 图片
                      </button>
                    </div>
                    {manualType === 'link' ? (
                      <input type="url" placeholder="说明书链接" value={formData.manualUrl} onChange={e => setFormData({ ...formData, manualUrl: e.target.value })}
                        className="w-full px-4 py-3 border border-stone-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none" />
                    ) : (
                      <div className="flex items-center gap-3">
                        {formData.manualImageId && imageUrls[formData.manualImageId] ? (
                          <div className="relative w-20 h-20 rounded-lg overflow-hidden bg-stone-100 group">
                            <img src={imageUrls[formData.manualImageId]} alt="说明书" className="w-full h-full object-cover" />
                            <button
                              type="button"
                              onClick={removeManualImage}
                              className="absolute top-1 right-1 p-1 bg-red-500 text-white rounded-full sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <label className="flex items-center gap-2 px-4 py-2 border border-stone-200 rounded-lg hover:bg-stone-50 cursor-pointer transition-colors">
                            <ImageIcon className="w-4 h-4" />
                            <span className="text-sm">上传说明书</span>
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleManualImageUpload}
                              className="hidden"
                            />
                          </label>
                        )}
                      </div>
                    )}
                  </div>

                  {(saveError || saveStage) && (
                    <div
                      className={`flex items-start gap-2 px-3 py-2 rounded-lg text-xs ${
                        saveError ? 'bg-red-50 text-red-600' : 'bg-indigo-50 text-indigo-600'
                      }`}
                    >
                      {saveError ? (
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                      ) : (
                        <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" />
                      )}
                      <span className="flex-1">{saveError || saveStage}</span>
                    </div>
                  )}

                  <div className="flex gap-3 pt-4">
                    <button type="button" onClick={cancelForm} disabled={saving} className="flex-1 py-3 border border-stone-200 rounded-xl hover:bg-stone-50 transition-colors disabled:opacity-50">取消</button>
                    <button
                      type="submit"
                      disabled={saving || uploading}
                      className="flex-1 py-3 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-colors disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                    >
                      {saving ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />
                          {saveStage ? '整理中…' : '保存中…'}
                        </>
                      ) : uploading ? (
                        '照片上传中…'
                      ) : (
                        '保存'
                      )}
                    </button>
                  </div>
                </form>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Tag Manager Modal */}
        {showTagManager && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => { setShowTagManager(false); setEditingTag(null); }}>
            <div className="bg-white rounded-2xl p-6 w-full max-w-md" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold">管理分类标签</h3>
                <button onClick={() => { setShowTagManager(false); setEditingTag(null); }} className="p-2 hover:bg-stone-100 rounded-lg"><X size={20} /></button>
              </div>
              <div className="space-y-3 mb-4 max-h-64 overflow-y-auto">
                {categories.map(cat => {
                  const tc = getTagColorOnly(cat) || THEME_COLORS[0];
                  return (
                    <div key={cat} className="flex items-center gap-2">
                      {editingTag === cat ? (
                        <>
                          <input value={editTagName} onChange={e => setEditTagName(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { const newName = editTagName.trim(); if (newName && newName !== cat) { const updated = items.map(i => i.category === cat ? { ...i, category: newName } : i); saveItems(updated); const newMap = { ...tagColors, [newName]: tagColors[cat] }; delete newMap[cat]; setTagColors(newMap); storage.set(TAG_COLOR_KEY, newMap); if (categoryFilter === cat) setCategoryFilter(newName); } setEditingTag(null); } if (e.key === 'Escape') setEditingTag(null); }}
                            className="flex-1 px-3 py-2 border border-indigo-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-sm" autoFocus />
                          <button onClick={() => { const newName = editTagName.trim(); if (newName && newName !== cat) { const updated = items.map(i => i.category === cat ? { ...i, category: newName } : i); saveItems(updated); const newMap = { ...tagColors, [newName]: tagColors[cat] }; delete newMap[cat]; setTagColors(newMap); storage.set(TAG_COLOR_KEY, newMap); if (categoryFilter === cat) setCategoryFilter(newName); } setEditingTag(null); }} className="p-1.5 text-green-600 hover:bg-green-50 rounded-lg"><Edit2 size={16} /></button>
                          <button onClick={() => setEditingTag(null)} className="p-1.5 text-stone-400 hover:bg-stone-100 rounded-lg"><X size={16} /></button>
                        </>
                      ) : (
                        <>
                          <div className={`w-3 h-3 rounded-full shrink-0 ${tc.dot}`} />
                          <span className="flex-1 px-3 py-2 bg-stone-50 rounded-lg text-sm">{cat}</span>
                          <select value={tagColors[cat] ?? 0} onChange={e => { const newMap = { ...tagColors, [cat]: parseInt(e.target.value) }; setTagColors(newMap); storage.set(TAG_COLOR_KEY, newMap); }}
                            className="text-[10px] border border-stone-200 rounded px-1 py-1 bg-white">
                            {THEME_COLORS.map((tc, i) => <option key={i} value={i}>{tc.name}</option>)}
                          </select>
                          <button onClick={() => { setEditingTag(cat); setEditTagName(cat); }} className="p-1.5 text-stone-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg"><Edit2 size={16} /></button>
                          <button onClick={() => setConfirm({ kind: 'deleteTag', tag: cat, count: items.filter(i => i.category === cat).length })} className="p-1.5 text-stone-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title="删除标签"><Trash2 size={16} /></button>
                        </>
                      )}
                    </div>
                  );
                })}
                {categories.length === 0 && <p className="text-sm text-stone-400 text-center py-4">暂无标签</p>}
              </div>
              <div className="flex items-center gap-2 border-t border-stone-100 pt-4">
                <input value={newTagName} onChange={e => setNewTagName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { const name = newTagName.trim(); if (name && !categories.includes(name)) { const used = new Set(Object.values(tagColors)); const avail = THEME_COLORS.map((_, i) => i).filter(i => !used.has(i)); const picked = avail.length > 0 ? avail[0] : 0; const newMap = { ...tagColors, [name]: picked }; setTagColors(newMap); storage.set(TAG_COLOR_KEY, newMap); setNewTagName(''); } } }}
                  placeholder="输入新标签名称" className="flex-1 px-4 py-2 border border-stone-200 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-sm" />
                <button onClick={() => { const name = newTagName.trim(); if (name && !categories.includes(name)) { const used = new Set(Object.values(tagColors)); const avail = THEME_COLORS.map((_, i) => i).filter(i => !used.has(i)); const picked = avail.length > 0 ? avail[0] : 0; const newMap = { ...tagColors, [name]: picked }; setTagColors(newMap); storage.set(TAG_COLOR_KEY, newMap); setNewTagName(''); } }} disabled={!newTagName.trim()}
                  className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 text-sm">添加</button>
              </div>
            </div>
          </div>
        )}

        <ImageViewer
          images={viewerImages}
          initialIndex={viewerIndex}
          isOpen={viewerOpen}
          onClose={() => setViewerOpen(false)}
        />

        <ConfirmDialog
          open={confirm !== null}
          title={
            confirm?.kind === 'deleteItem'
              ? `删除「${confirm.name}」？`
              : confirm?.kind === 'deletePhoto'
              ? `删除第 ${confirm.index + 1} 张照片？`
              : confirm?.kind === 'clearPhotos'
              ? `清空全部 ${confirm.count} 张照片？`
              : confirm?.kind === 'deleteTag'
              ? `删除分类「${confirm.tag}」？`
              : ''
          }
          message={
            confirm?.kind === 'deleteItem'
              ? '这条台账及其全部照片、说明书图都会被删除，操作不可撤销。'
              : confirm?.kind === 'deletePhoto'
              ? '照片会被永久删除。如果它是封面，剩余的第一张会自动成为新封面。'
              : confirm?.kind === 'clearPhotos'
              ? '台账本身会保留，只保留名称与费用信息；照片无法恢复。'
              : confirm?.kind === 'deleteTag'
              ? confirm.count > 0
                ? `该分类下有 ${confirm.count} 条台账，删除后它们会被归为「未分类」，记录内容不受影响。`
                : '该分类下没有台账。'
              : undefined
          }
          busy={confirmBusy}
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      </div>
    </div>
  );
}
