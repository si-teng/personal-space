import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Search, Package, Calendar, DollarSign, FileText, Trash2, Edit2, X, Image as ImageIcon, Link as LinkIcon, Loader2, Archive, Settings, Check, Star, AlertCircle } from 'lucide-react';
import { InventoryItem } from '../types';
import { storage } from '../utils/storage';
import { STORAGE_KEYS } from '../types';
import { imageManager } from '../utils/imageManager';
import { useThumbRefresh } from '../utils/maintenance';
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
const TAG_COLOR_KEY = STORAGE_KEYS.INVENTORY_TAG_COLORS;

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
  /** 标签管理内的校验提示（重名 / 空名） */
  const [tagError, setTagError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showDetail, setShowDetail] = useState<InventoryItem | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [manualType, setManualType] = useState<'link' | 'image'>('link');
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  /** 缩略图地址：卡片与网格使用，原图地址保留给大图查看 */
  const [displayUrls, setDisplayUrls] = useState<Record<string, string>>({});
  // 后台补图完成后把新地址并进来，卡片当场换成小图，无需刷新页面
  useThumbRefresh((updates) => setDisplayUrls((prev) => ({ ...prev, ...updates })));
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

      // 批量签发：整个列表最多 2 次签名请求，取代逐张各发 1 次请求
      const ids = Array.from(allImageIds);
      const [fullMap, rawDisplay] = await Promise.all([
        imageManager.getImageUrls(ids),
        imageManager.getDisplayUrls(ids),
      ]);
      const displayMap: Record<string, string> = {};
      ids.forEach((id) => {
        displayMap[id] = rawDisplay[id] || fullMap[id] || '';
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
    // 正在编辑的物品若选中了被删标签，同步清空选中
    setFormData((prev) => (prev.category === tag ? { ...prev, category: '' } : prev));
  };

  /** 新增分类标签：写入颜色表即成为可用分类，并自动选中到当前物品表单 */
  const addTag = (rawName: string) => {
    const name = rawName.trim();
    if (!name) {
      setTagError('请输入分类名称');
      return;
    }
    if (categories.includes(name)) {
      setTagError(`分类「${name}」已存在`);
      return;
    }
    const used = new Set(Object.values(tagColors));
    const available = THEME_COLORS.map((_, i) => i).filter((i) => !used.has(i));
    const picked = available.length > 0 ? available[0] : 0;
    const newMap = { ...tagColors, [name]: picked };
    setTagColors(newMap);
    storage.set(TAG_COLOR_KEY, newMap);
    setNewTagName('');
    setTagError('');
    setFormData((prev) => ({ ...prev, category: name }));
  };

  /** 重命名分类标签：同步更新物品条目、颜色表、筛选与表单选中项 */
  const renameTag = (tag: string, rawName: string) => {
    const name = rawName.trim();
    if (name === tag) {
      setEditingTag(null);
      setTagError('');
      return;
    }
    if (!name) {
      setTagError('分类名称不能为空');
      return;
    }
    if (categories.includes(name)) {
      setTagError(`分类「${name}」已存在`);
      return;
    }
    saveItems(items.map((i) => (i.category === tag ? { ...i, category: name } : i)));
    const newMap = { ...tagColors, [name]: tagColors[tag] ?? 0 };
    delete newMap[tag];
    setTagColors(newMap);
    storage.set(TAG_COLOR_KEY, newMap);
    if (categoryFilter === tag) setCategoryFilter(name);
    setFormData((prev) => (prev.category === tag ? { ...prev, category: name } : prev));
    setEditingTag(null);
    setEditTagName('');
    setTagError('');
  };

  /** 关闭标签管理弹窗：同时重置编辑与输入状态 */
  const closeTagManager = () => {
    setShowTagManager(false);
    setEditingTag(null);
    setEditTagName('');
    setNewTagName('');
    setTagError('');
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

  /**
   * 全部分类：已使用的分类 + 标签表里已定义但暂未使用的分类。
   * 旧实现只从 items 取分类，导致在标签管理里新建的空标签不出现、无法使用。
   */
  const categories = Array.from(
    new Set([
      ...items.map((i) => i.category).filter(Boolean),
      ...Object.keys(tagColors).filter(Boolean),
    ])
  ).sort((a, b) => {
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
    <div className="min-h-screen bg-warm-white px-3 sm:px-6 pt-8 sm:pt-10 pb-6">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3 mb-6 sm:mb-8 lg:gap-x-5">
          <div className="min-w-0 flex-1 lg:flex-none">
            <h1 className="page-title text-[22px] sm:text-3xl flex items-center gap-2 sm:gap-3 whitespace-nowrap">
              <Package className="w-6 h-6 sm:w-8 sm:h-8 text-indigo-600 shrink-0" />
              物品台账
            </h1>
          </div>
          {/* 标签筛选：紧邻标题（≥lg 同行，小屏在标题下一行） */}
          <div className="order-3 flex w-full flex-wrap items-center gap-2 lg:order-none lg:w-auto lg:flex-1 lg:min-w-0" role="group" aria-label="按标签筛选">
            <button onClick={() => setCategoryFilter('')} aria-pressed={!categoryFilter} className={`chip ${!categoryFilter ? 'is-active' : ''}`}>全部</button>
            {categories.map(cat => {
              return (
                <button key={cat} onClick={() => setCategoryFilter(cat)} aria-pressed={categoryFilter === cat}
                  className={`chip ${categoryFilter === cat ? 'is-active' : ''}`}>{cat}</button>
              );
            })}
          </div>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button onClick={() => { setShowSearch(!showSearch); if (showSearch) setSearchTerm(''); }} className={`p-2.5 rounded-lg transition shrink-0 ${showSearch ? 'bg-indigo-100 text-indigo-600' : 'text-stone-400 hover:text-stone-600 hover:bg-stone-100'}`} title="搜索物品" aria-label="搜索物品">
              <Search size={18} />
            </button>
            <button onClick={openAdd} className="flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2.5 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-colors text-sm font-medium whitespace-nowrap shrink-0">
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
                className="bg-white rounded-2xl p-4 sm:p-6 w-full max-w-2xl modal-sheet-90 overflow-y-auto" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h2 className="text-lg sm:text-xl font-bold min-w-0 truncate">{showDetail.name}</h2>
                  <button onClick={() => setShowDetail(null)} className="p-2 hover:bg-stone-100 rounded-lg"><X className="w-5 h-5" /></button>
                </div>

                {(showDetail.imageUrls || []).length === 0 ? (
                  <div className="mb-6 rounded-xl overflow-hidden aspect-[4/3] bg-stone-50">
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
                                className="w-full aspect-[4/3] object-cover cursor-zoom-in"
                                onClick={() => openImageViewer(showDetail, index)}
                              />
                            ) : (
                              <div className="w-full aspect-[4/3] flex items-center justify-center text-stone-300">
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
                          <img src={manualImageUrl} alt="说明书" className="w-full aspect-[4/3] object-contain bg-stone-50 hover:bg-stone-100 transition-colors" />
                        ) : (
                          <div className="w-full aspect-[4/3] flex items-center justify-center bg-stone-50">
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
              <motion.div initial={{ scale: 0.96 }} animate={{ scale: 1 }} exit={{ scale: 0.96 }}
                className="bg-white rounded-2xl w-full max-w-[920px] modal-sheet-92 flex flex-col shadow-2xl overflow-hidden">
                {/* 头部 */}
                <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-stone-100 flex items-start justify-between gap-4 shrink-0">
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-semibold text-stone-800">
                      {editingItem ? '编辑物品' : '添加物品'}
                    </h2>
                    <p className="mt-1 text-xs text-stone-400 leading-relaxed">
                      登记物品照片、名称、分类、价格与说明书，所有内容集中在一屏内完成编辑。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { if (!saving) cancelForm(); }}
                    disabled={saving}
                    className="p-1.5 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 disabled:opacity-50 shrink-0"
                    title="关闭"
                  >
                    <X size={18} />
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
                  {/* 主体：左右两栏，桌面端无需滚动即可编辑全部字段 */}
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
                    <div className="grid grid-cols-1 md:grid-cols-[minmax(0,330px)_minmax(0,1fr)] gap-5 sm:gap-6">
                      {/* 左栏：照片 / 名称 / 分类 */}
                      <div className="min-w-0 space-y-4">
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <label className="text-xs font-medium text-stone-500">物品照片</label>
                            <span className="text-[11px] text-stone-400">可留空</span>
                          </div>
                          <ImageUploader
                            images={formData.imageIds}
                            onChange={(ids) => setFormData(prev => ({ ...prev, imageIds: ids }))}
                            coverId={formData.coverId}
                            onCoverChange={(id) => setFormData(prev => ({ ...prev, coverId: id }))}
                            onUploaded={(id) => sessionUploads.current.push(id)}
                            onUploadingChange={setUploading}
                            uploadPrefix="inventory"
                            maxImages={5}
                            gridClassName="grid-cols-3"
                            emptyLabel="还没有物品照片"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-medium text-stone-500">
                              物品名称 <span className="text-rose-500">*</span>
                            </label>
                            <span className="text-[11px] text-stone-400">{formData.name.length} 字</span>
                          </div>
                          <input
                            type="text"
                            placeholder="例如：iPhone 16 Pro"
                            value={formData.name}
                            onChange={e => setFormData({ ...formData, name: e.target.value })}
                            className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                            required
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-medium text-stone-500">物品分类</label>
                            <button
                              type="button"
                              onClick={() => { setTagError(''); setShowTagManager(true); }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 -mr-1 text-[11px] text-stone-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-md transition-colors"
                              title="管理分类标签"
                            >
                              <Settings size={13} /> 管理分类
                            </button>
                          </div>
                          {categories.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {categories.map(cat => {
                                const tc = getTagColorOnly(cat) || THEME_COLORS[0];
                                const selected = formData.category === cat;
                                return (
                                  <button
                                    key={cat}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => setFormData(prev => ({ ...prev, category: selected ? '' : cat }))}
                                    className={`px-3 py-1.5 text-xs rounded-full border transition-colors ${tc.bg} ${tc.text} ${tc.border} ${selected ? 'ring-2 ring-indigo-400' : 'hover:brightness-95'}`}
                                  >
                                    {cat}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-stone-200 bg-stone-50/60 px-3 py-2">
                              <span className="text-xs text-stone-400">还没有分类标签</span>
                              <button
                                type="button"
                                onClick={() => { setTagError(''); setShowTagManager(true); }}
                                className="text-xs font-medium text-indigo-600 hover:text-indigo-700 shrink-0"
                              >
                                去新建
                              </button>
                            </div>
                          )}
                          {formData.category && (
                            <p className="mt-1.5 text-[11px] text-stone-400">
                              已选「{formData.category}」，再次点击可取消选择
                            </p>
                          )}
                        </div>
                      </div>

                      {/* 右栏：购买信息 / 展示模式 / 退役 / 说明书 */}
                      <div className="min-w-0 space-y-4">
                        <div>
                          <label className="block text-xs font-medium text-stone-500 mb-1.5">
                            购买时间与价格 <span className="text-rose-500">*</span>
                          </label>
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <span className="block text-[11px] text-stone-400 mb-1">购买日期</span>
                              <input
                                type="date"
                                value={formData.purchaseDate}
                                onChange={e => setFormData({ ...formData, purchaseDate: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                                required
                              />
                            </div>
                            <div>
                              <span className="block text-[11px] text-stone-400 mb-1">购买价格（元）</span>
                              <input
                                type="number"
                                placeholder="例如：6828"
                                value={formData.cost}
                                onChange={e => setFormData({ ...formData, cost: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                                required
                              />
                            </div>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-stone-500 mb-1.5">费用展示模式</label>
                          <div className="flex bg-stone-100 rounded-xl p-0.5">
                            {(Object.entries(viewModeLabels) as [CostViewMode, { short: string; full: string }][]).map(([mode, label]) => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => setFormData({ ...formData, costViewMode: mode })}
                                className={`flex-1 px-3 py-2 text-sm rounded-lg transition-colors ${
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
                          <div className="flex items-center justify-between h-8">
                            <span className="text-xs font-medium text-stone-500">是否已退役</span>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-stone-400">{formData.retireDate ? '已退役' : '使用中'}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setFormData({
                                    ...formData,
                                    retireDate: formData.retireDate
                                      ? ''
                                      : (() => {
                                          const d = new Date();
                                          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                                        })(),
                                  });
                                }}
                                className={`relative w-10 h-6 rounded-full transition-colors ${formData.retireDate ? 'bg-amber-500' : 'bg-stone-300'}`}
                                aria-label="切换是否已退役"
                              >
                                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${formData.retireDate ? 'translate-x-4' : ''}`} />
                              </button>
                            </div>
                          </div>
                          {formData.retireDate && (
                            <div className="mt-2">
                              <label className="block text-[11px] text-stone-400 mb-1">退役时间</label>
                              <input
                                type="date"
                                value={formData.retireDate}
                                onChange={e => setFormData({ ...formData, retireDate: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                              />
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-stone-500 mb-1.5">说明书</label>
                          <div className="flex items-center gap-2 mb-2">
                            <button
                              type="button"
                              onClick={() => setManualType('link')}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs transition-colors ${manualType === 'link' ? 'bg-indigo-100 text-indigo-600 font-medium' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
                            >
                              <LinkIcon className="w-3.5 h-3.5" /> 链接
                            </button>
                            <button
                              type="button"
                              onClick={() => setManualType('image')}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs transition-colors ${manualType === 'image' ? 'bg-indigo-100 text-indigo-600 font-medium' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
                            >
                              <ImageIcon className="w-3.5 h-3.5" /> 图片
                            </button>
                          </div>
                          {manualType === 'link' ? (
                            <input
                              type="url"
                              placeholder="说明书链接"
                              value={formData.manualUrl}
                              onChange={e => setFormData({ ...formData, manualUrl: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-stone-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          ) : (
                            <div className="flex items-center gap-3">
                              {formData.manualImageId && imageUrls[formData.manualImageId] ? (
                                <div className="relative w-20 h-20 rounded-xl overflow-hidden bg-stone-100 group">
                                  <img src={imageUrls[formData.manualImageId]} alt="说明书" className="w-full h-full object-cover" />
                                  <button
                                    type="button"
                                    onClick={removeManualImage}
                                    className="absolute top-1.5 right-1.5 h-7 w-7 inline-flex items-center justify-center bg-red-500 text-white rounded-full shadow-sm transition-opacity"
                                    title="移除说明书图片"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <label className="flex items-center gap-2 px-4 h-10 border border-dashed border-stone-300 rounded-xl hover:bg-stone-50 cursor-pointer transition-colors text-sm text-stone-600">
                                  <ImageIcon className="w-4 h-4" />
                                  <span>上传说明书图片</span>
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
                        {saveError ? (
                          <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        ) : (
                          <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" />
                        )}
                        <span className="flex-1">{saveError || saveStage}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-2.5">
                      <span className="mr-auto text-[11.5px] text-stone-400 hidden sm:inline">
                        {editingItem ? '保存后立即更新台账与日均成本' : '保存后自动计入物品台账与费用统计'}
                      </span>
                      <button
                        type="button"
                        onClick={cancelForm}
                        disabled={saving}
                        className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={saving || uploading}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 bg-indigo-600 text-white rounded-xl text-sm font-medium hover:bg-indigo-700 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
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
                </form>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Tag Manager Modal：从物品弹窗内打开，层级高于物品弹窗（z-50），低于确认框（z-[70]） */}
        {showTagManager && (
          <div className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4" onClick={closeTagManager}>
            <div className="bg-white rounded-2xl w-full max-w-md max-h-[88vh] flex flex-col shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
              {/* 头部 */}
              <div className="px-5 pt-5 pb-4 border-b border-stone-100 flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-stone-800">管理分类标签</h3>
                  <p className="mt-1 text-xs text-stone-400 leading-relaxed">
                    新增、重命名、换色或删除；重命名与删除会自动同步到台账条目。
                  </p>
                </div>
                <button type="button" onClick={closeTagManager} className="p-1.5 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 shrink-0" title="关闭">
                  <X size={18} />
                </button>
              </div>

              {/* 标签列表 */}
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-2">
                {categories.length === 0 ? (
                  <p className="text-sm text-stone-400 text-center py-6">暂无分类标签，可在下方新增</p>
                ) : (
                  categories.map(cat => {
                    const tc = getTagColorOnly(cat) || THEME_COLORS[0];
                    const used = items.filter(i => i.category === cat).length;
                    return (
                      <div key={cat} className="flex items-center gap-2 rounded-xl border border-stone-100 bg-stone-50/60 px-3 py-2">
                        {editingTag === cat ? (
                          <>
                            <span className={`w-3 h-3 rounded-full shrink-0 ${tc.dot}`} />
                            <input
                              value={editTagName}
                              onChange={e => { setEditTagName(e.target.value); setTagError(''); }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') renameTag(cat, editTagName);
                                if (e.key === 'Escape') { setEditingTag(null); setEditTagName(''); setTagError(''); }
                              }}
                              className="flex-1 min-w-0 h-9 px-3 border border-indigo-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-sm bg-white"
                              autoFocus
                            />
                            <button type="button" onClick={() => renameTag(cat, editTagName)} className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg" title="保存重命名" aria-label="保存重命名">
                              <Check size={16} />
                            </button>
                            <button type="button" onClick={() => { setEditingTag(null); setEditTagName(''); setTagError(''); }} className="p-1.5 text-stone-400 hover:bg-stone-100 rounded-lg" title="取消重命名" aria-label="取消重命名">
                              <X size={16} />
                            </button>
                          </>
                        ) : (
                          <>
                            <span className={`w-3 h-3 rounded-full shrink-0 ${tc.dot}`} />
                            <span className="flex-1 min-w-0 truncate text-sm text-stone-700">{cat}</span>
                            <span className="text-[11px] text-stone-400 shrink-0">{used} 条</span>
                            <select
                              value={tagColors[cat] ?? 0}
                              onChange={e => {
                                const newMap = { ...tagColors, [cat]: parseInt(e.target.value) };
                                setTagColors(newMap);
                                storage.set(TAG_COLOR_KEY, newMap);
                              }}
                              aria-label={`${cat} 标签颜色`}
                              className="h-8 text-[11px] border border-stone-200 rounded-lg px-1.5 bg-white text-stone-600 outline-none focus:ring-2 focus:ring-indigo-500"
                            >
                              {THEME_COLORS.map((color, i) => <option key={i} value={i}>{color.name}</option>)}
                            </select>
                            <button
                              type="button"
                              onClick={() => { setEditingTag(cat); setEditTagName(cat); setTagError(''); }}
                              className="p-1.5 text-stone-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg"
                              title="重命名"
                              aria-label={`重命名分类 ${cat}`}
                            >
                              <Edit2 size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirm({ kind: 'deleteTag', tag: cat, count: used })}
                              className="p-1.5 text-stone-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                              title="删除分类"
                              aria-label={`删除分类 ${cat}`}
                            >
                              <Trash2 size={15} />
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
                {tagError && <p className="text-xs text-rose-500 pt-0.5">{tagError}</p>}
              </div>

              {/* 新增 */}
              <div className="px-5 py-4 border-t border-stone-100 shrink-0">
                <div className="flex items-center gap-2">
                  <input
                    value={newTagName}
                    onChange={e => { setNewTagName(e.target.value); setTagError(''); }}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(newTagName); } }}
                    placeholder="输入新分类名称，回车添加"
                    maxLength={12}
                    className="flex-1 min-w-0 h-10 px-3 border border-stone-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => addTag(newTagName)}
                    disabled={!newTagName.trim()}
                    className="h-10 px-4 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium shrink-0"
                  >
                    添加
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-stone-400">新增的分类会自动选中到当前物品，修改即时生效。</p>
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
