import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Flag, Plus, Search, X, ArrowLeft, Pencil, Trash2, MoreHorizontal, GripVertical,
  SlidersHorizontal, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, ImageOff, Check, CheckCircle2,
  Wallet, ArrowUpDown,
} from 'lucide-react';
import {
  LongTermData,
  LongTermMatter,
  LongTermRecord,
  STORAGE_KEYS,
} from '../types';
import { storage } from '../utils/storage';
import { imageManager } from '../utils/imageManager';
import { useThumbRefresh } from '../utils/maintenance';
import { ImageViewer } from '../components/ImageViewer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { LongTermMatterModal, MatterDraft } from '../components/LongTermMatterModal';
import { LongTermRecordModal, RecordDraft } from '../components/LongTermRecordModal';
import LongTermCategoryPickerModal from '../components/LongTermCategoryPickerModal';
import {
  catColor,
  collectLongTermImageIds,
  countByCategory,
  filterRecordsByKeyword,
  formatAmount,
  formatDate,
  formatRecordDateTime,
  formatShortDate,
  getCategoryById,
  getMatterCoverId,
  getMatterStats,
  groupRecordsByMonth,
  matterTint,
  normalizeDisplayedIds,
  normalizeLongTermData,
  recordSummary,
  resolveDisplayedCategories,
} from '../utils/longterm';
import {
  deleteMediaBatchQuietly,
  dedupeIds,
  newMediaId,
} from '../utils/media';
import { collectReferencedIds } from '../utils/references';
import { formatTime } from '../utils/journal';

type ConfirmState =
  | { kind: 'record'; record: LongTermRecord }
  | { kind: 'matter'; matter: LongTermMatter };

/** 长期事项：总览（/longterm）与事项详情（/longterm/:matterId）共用一页 */
export default function LongTermPage() {
  const { matterId } = useParams<{ matterId?: string }>();
  const navigate = useNavigate();

  const [data, setData] = useState<LongTermData>(() =>
    normalizeLongTermData(storage.get<unknown>(STORAGE_KEYS.LONGTERM))
  );
  const [displayUrls, setDisplayUrls] = useState<Record<string, string>>({});
  const [fullUrls, setFullUrls] = useState<Record<string, string>>({});
  const requestedIds = useRef<Set<string>>(new Set());
  const sessionUploads = useRef<string[]>([]);

  // 总览页状态
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'done'>('all');
  const [overviewKeyword, setOverviewKeyword] = useState('');
  const [overviewSearchOpen, setOverviewSearchOpen] = useState(false);
  const overviewSearchRef = useRef<HTMLInputElement>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // 详情页状态
  const [detailKeyword, setDetailKeyword] = useState('');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [dragColId, setDragColId] = useState<string | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);

  // 弹窗
  const [matterModalOpen, setMatterModalOpen] = useState(false);
  const [editingMatter, setEditingMatter] = useState<LongTermMatter | null>(null);
  const [matterModalKey, setMatterModalKey] = useState(0);
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<LongTermRecord | null>(null);
  const [recordDefaultCategoryId, setRecordDefaultCategoryId] = useState<string | undefined>(undefined);
  const [recordModalKey, setRecordModalKey] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);

  // 图片查看器
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerImages, setViewerImages] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);

  // 二次确认
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const persist = useCallback((next: LongTermData) => {
    setData(next);
    storage.set(STORAGE_KEYS.LONGTERM, next);
    void storage.flush();
  }, []);

  // 路由切换（总览 ↔ 详情）时清理临时视图状态
  useEffect(() => {
    setDetailKeyword('');
    setExpandedId(null);
    setSortOrder('desc');
    setDragColId(null);
    setDragOverColId(null);
    setPickerOpen(false);
    setRecordModalOpen(false);
    setEditingRecord(null);
    setRecordDefaultCategoryId(undefined);
    setOpenMenuId(null);
  }, [matterId]);

  // 搜索框展开后自动聚焦；收起时清空关键词，避免隐藏条件继续过滤
  useEffect(() => {
    if (overviewSearchOpen) overviewSearchRef.current?.focus();
  }, [overviewSearchOpen]);

  const closeOverviewSearch = () => {
    setOverviewSearchOpen(false);
    setOverviewKeyword('');
  };

  // 点击页面空白关闭卡片「更多」菜单
  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openMenuId]);

  // 批量签发图片地址：列表用缩略图，大图查看器用原图
  useEffect(() => {
    const allIds = collectLongTermImageIds(data);
    const missing = allIds.filter((id) => !requestedIds.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => requestedIds.current.add(id));
    void (async () => {
      try {
        const [fullMap, displayMap] = await Promise.all([
          imageManager.getImageUrls(missing),
          imageManager.getDisplayUrls(missing),
        ]);
        setFullUrls((prev) => ({ ...prev, ...fullMap }));
        setDisplayUrls((prev) => {
          const next = { ...prev };
          missing.forEach((id) => {
            next[id] = displayMap[id] || fullMap[id] || prev[id] || '';
          });
          return next;
        });
      } catch {
        // 签名失败时保留占位图；下次数据变更会重试
        missing.forEach((id) => requestedIds.current.delete(id));
      }
    })();
  }, [data]);

  // 后台补齐缩略图后，列表当场换成小图
  useThumbRefresh((updates) => setDisplayUrls((prev) => ({ ...prev, ...updates })));

  const activeMatter = useMemo(
    () => (matterId ? data.matters.find((item) => item.id === matterId) ?? null : null),
    [data.matters, matterId]
  );

  const recordsByMatter = useMemo(() => {
    const map = new Map<string, LongTermRecord[]>();
    data.records.forEach((record) => {
      const list = map.get(record.matterId);
      if (list) list.push(record);
      else map.set(record.matterId, [record]);
    });
    return map;
  }, [data.records]);

  /** 清理本次编辑会话中新增、但未提交的图片 */
  const cleanupPendingUploads = useCallback(() => {
    const pending = sessionUploads.current;
    sessionUploads.current = [];
    if (pending.length === 0) return;
    const refs = collectReferencedIds();
    const orphans = pending.filter((id) => !refs.has(id));
    if (orphans.length > 0) void deleteMediaBatchQuietly(orphans);
  }, []);

  const cleanupRemovedImages = useCallback(async (removed: Array<string | undefined>) => {
    const ids = removed.filter((id): id is string => Boolean(id));
    if (ids.length === 0) return;
    // 写入缓存后立即按全站引用复核，只删真正无人使用的文件
    const refs = collectReferencedIds();
    const orphans = ids.filter((id) => !refs.has(id));
    if (orphans.length > 0) await deleteMediaBatchQuietly(orphans);
  }, []);

  // ===== 事项弹窗 =====
  const openNewMatter = () => {
    sessionUploads.current = [];
    setEditingMatter(null);
    setMatterModalKey((key) => key + 1);
    setMatterModalOpen(true);
    setOpenMenuId(null);
  };

  const openEditMatter = (matter: LongTermMatter) => {
    sessionUploads.current = [];
    setEditingMatter(matter);
    setMatterModalKey((key) => key + 1);
    setMatterModalOpen(true);
    setOpenMenuId(null);
  };

  const closeMatterModal = (discardUploads = false) => {
    if (discardUploads) cleanupPendingUploads();
    setMatterModalOpen(false);
    setEditingMatter(null);
  };

  const handleMatterSubmit = async (draft: MatterDraft) => {
    const now = new Date().toISOString();
    if (editingMatter) {
      const old = editingMatter;
      const nextCategoryIds = new Set(draft.categories.map((item) => item.id));
      const fallbackCategoryId = draft.categories[0].id;
      // 被删分类下的记录归入第一个剩余分类，避免成为无归属记录
      const reassigned = data.records.some(
        (record) => record.matterId === old.id && !nextCategoryIds.has(record.categoryId)
      );
      const nextRecords = reassigned
        ? data.records.map((record) =>
            record.matterId === old.id && !nextCategoryIds.has(record.categoryId)
              ? { ...record, categoryId: fallbackCategoryId, updatedAt: now }
              : record
          )
        : data.records;
      const tempMatter: LongTermMatter = { ...old, categories: draft.categories };
      const updated: LongTermMatter = {
        ...old,
        name: draft.name,
        goal: draft.goal || '',
        icon: draft.icon,
        color: draft.color,
        coverImageId: draft.coverImageId,
        categories: draft.categories,
        displayedCategoryIds: old.displayedCategoryIds
          ? normalizeDisplayedIds(tempMatter, old.displayedCategoryIds)
          : undefined,
        status: draft.status,
        updatedAt: now,
      };
      persist({
        matters: data.matters.map((item) => (item.id === old.id ? updated : item)),
        records: nextRecords,
      });
      sessionUploads.current = [];
      setMatterModalOpen(false);
      setEditingMatter(null);
      if (old.coverImageId && old.coverImageId !== draft.coverImageId) {
        await cleanupRemovedImages([old.coverImageId]);
      }
      return;
    }

    const matter: LongTermMatter = {
      id: newMediaId('matter'),
      name: draft.name,
      goal: draft.goal || '',
      icon: draft.icon,
      color: draft.color,
      coverImageId: draft.coverImageId,
      categories: draft.categories,
      displayedCategoryIds:
        draft.categories.length > 3 ? draft.categories.slice(0, 3).map((item) => item.id) : undefined,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    persist({ ...data, matters: [matter, ...data.matters] });
    sessionUploads.current = [];
    setMatterModalOpen(false);
    navigate(`/longterm/${matter.id}`);
  };

  // ===== 记录页弹窗 =====
  const openNewRecord = (categoryId?: string) => {
    sessionUploads.current = [];
    setEditingRecord(null);
    setRecordDefaultCategoryId(categoryId);
    setRecordModalKey((key) => key + 1);
    setRecordModalOpen(true);
  };

  const openEditRecord = (record: LongTermRecord) => {
    sessionUploads.current = [];
    setEditingRecord(record);
    setRecordDefaultCategoryId(record.categoryId);
    setRecordModalKey((key) => key + 1);
    setRecordModalOpen(true);
  };

  const closeRecordModal = (discardUploads = false) => {
    if (discardUploads) cleanupPendingUploads();
    setRecordModalOpen(false);
    setEditingRecord(null);
    setRecordDefaultCategoryId(undefined);
  };

  const handleRecordSubmit = async (draft: RecordDraft) => {
    if (!activeMatter) return;
    const now = new Date().toISOString();
    const id = editingRecord?.id ?? newMediaId('record');
    const finalIds = dedupeIds(draft.imageIds);
    const nextRecord: LongTermRecord = {
      id,
      matterId: activeMatter.id,
      categoryId: draft.categoryId,
      title: draft.title,
      content: draft.content,
      occurredAt: draft.occurredAt,
      amount: draft.amount,
      achievement: draft.achievement,
      imageIds: finalIds,
      createdAt: editingRecord?.createdAt ?? now,
      updatedAt: now,
    };
    const nextData: LongTermData = {
      matters: data.matters.map((item) =>
        item.id === activeMatter.id ? { ...item, updatedAt: now } : item
      ),
      records: editingRecord
        ? data.records.map((item) => (item.id === id ? nextRecord : item))
        : [nextRecord, ...data.records],
    };
    persist(nextData);
    const removed = editingRecord
      ? (editingRecord.imageIds || []).filter((oldId) => !finalIds.includes(oldId))
      : [];
    sessionUploads.current = [];
    setRecordModalOpen(false);
    setEditingRecord(null);
    if (removed.length > 0) await cleanupRemovedImages(removed);
  };

  // ===== 删除 / 状态 =====
  const toggleMatterStatus = (matter: LongTermMatter) => {
    const now = new Date().toISOString();
    persist({
      ...data,
      matters: data.matters.map((item) =>
        item.id === matter.id
          ? { ...item, status: item.status === 'done' ? 'active' : 'done', updatedAt: now }
          : item
      ),
    });
  };

  const deleteRecordNow = async (record: LongTermRecord) => {
    const now = new Date().toISOString();
    persist({
      matters: data.matters.map((item) =>
        item.id === record.matterId ? { ...item, updatedAt: now } : item
      ),
      records: data.records.filter((item) => item.id !== record.id),
    });
    setConfirm(null);
    setExpandedId((current) => (current === record.id ? null : current));
    setRecordModalOpen(false);
    setEditingRecord(null);
    await cleanupRemovedImages([...(record.imageIds || [])]);
  };

  const deleteMatterNow = async (matter: LongTermMatter) => {
    const ownRecords = data.records.filter((record) => record.matterId === matter.id);
    const removed: Array<string | undefined> = [
      matter.coverImageId,
      ...ownRecords.flatMap((record) => record.imageIds || []),
    ];
    persist({
      matters: data.matters.filter((item) => item.id !== matter.id),
      records: data.records.filter((record) => record.matterId !== matter.id),
    });
    setConfirm(null);
    setMatterModalOpen(false);
    setEditingMatter(null);
    setRecordModalOpen(false);
    setEditingRecord(null);
    setPickerOpen(false);
    if (matterId === matter.id) navigate('/longterm');
    await cleanupRemovedImages(removed);
  };

  const runConfirm = async () => {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      if (confirm.kind === 'record') await deleteRecordNow(confirm.record);
      else await deleteMatterNow(confirm.matter);
    } finally {
      setConfirmBusy(false);
    }
  };

  const confirmCopy = (() => {
    if (!confirm) return { title: '', message: '' };
    if (confirm.kind === 'record') {
      const photoCount = (confirm.record.imageIds || []).length;
      return {
        title: `删除记录页「${confirm.record.title}」？`,
        message:
          photoCount > 0
            ? `这页记录与 ${photoCount} 张图片都会被删除，无法恢复。`
            : '这页记录会被删除，无法恢复。',
      };
    }
    const own = data.records.filter((record) => record.matterId === confirm.matter.id).length;
    return {
      title: `删除事项「${confirm.matter.name}」？`,
      message: `该事项及其 ${own} 页记录、相关图片都会被一并删除，无法恢复。`,
    };
  })();

  // ===== 详情：展示分类 / 拖拽排序 / 图片查看 =====
  const handleDisplaySave = (ids: string[]) => {
    if (!activeMatter) return;
    const updated: LongTermMatter = {
      ...activeMatter,
      displayedCategoryIds: normalizeDisplayedIds(activeMatter, ids),
    };
    persist({
      ...data,
      matters: data.matters.map((item) => (item.id === activeMatter.id ? updated : item)),
    });
    setPickerOpen(false);
  };

  const handleColumnDrop = (targetId: string) => {
    if (!activeMatter || !dragColId) {
      setDragColId(null);
      setDragOverColId(null);
      return;
    }
    if (dragColId === targetId) {
      setDragColId(null);
      setDragOverColId(null);
      return;
    }
    const ids = resolveDisplayedCategories(activeMatter).map((item) => item.id);
    const from = ids.indexOf(dragColId);
    const to = ids.indexOf(targetId);
    if (from >= 0 && to >= 0) {
      const next = [...ids];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      const updated: LongTermMatter = {
        ...activeMatter,
        displayedCategoryIds: normalizeDisplayedIds(activeMatter, next),
      };
      persist({
        ...data,
        matters: data.matters.map((item) => (item.id === activeMatter.id ? updated : item)),
      });
    }
    setDragColId(null);
    setDragOverColId(null);
  };

  /** 触屏设备上拖拽栏头不可用，提供左右按钮调整三栏顺序（与拖拽共用同一份展示顺序） */
  const moveColumn = (categoryId: string, delta: number) => {
    if (!activeMatter) return;
    const ids = resolveDisplayedCategories(activeMatter).map((item) => item.id);
    const from = ids.indexOf(categoryId);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[from], next[to]] = [next[to], next[from]];
    const updated: LongTermMatter = {
      ...activeMatter,
      displayedCategoryIds: normalizeDisplayedIds(activeMatter, next),
    };
    persist({
      ...data,
      matters: data.matters.map((item) => (item.id === activeMatter.id ? updated : item)),
    });
  };

  const openViewer = (record: LongTermRecord, imageId: string) => {
    const urls = (record.imageIds || [])
      .map((id) => fullUrls[id] || displayUrls[id])
      .filter(Boolean);
    if (urls.length === 0) return;
    const target = fullUrls[imageId] || displayUrls[imageId];
    const index = target ? Math.max(0, urls.indexOf(target)) : 0;
    setViewerImages(urls);
    setViewerIndex(index);
    setViewerOpen(true);
  };

  // ===== 总览页筛选 =====
  const filteredMatters = useMemo(() => {
    let result = data.matters;
    if (statusFilter !== 'all') {
      result = result.filter((matter) => matter.status === statusFilter);
    }
    const kw = overviewKeyword.trim().toLowerCase();
    if (kw) {
      result = result.filter(
        (matter) =>
          matter.name.toLowerCase().includes(kw) ||
          (matter.goal || '').toLowerCase().includes(kw)
      );
    }
    return [...result].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }, [data.matters, statusFilter, overviewKeyword]);

  const statusCounts = useMemo(
    () => ({
      all: data.matters.length,
      active: data.matters.filter((matter) => matter.status === 'active').length,
      done: data.matters.filter((matter) => matter.status === 'done').length,
    }),
    [data.matters]
  );

  const renderOverview = () => (
    <div className="min-h-screen bg-warm-white px-4 sm:px-6 py-6">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3 lg:gap-x-5">
          <div className="min-w-0 flex-1 lg:flex-none">
            <h1 className="text-2xl sm:text-3xl font-bold text-stone-800">长期事项</h1>
            <p className="mt-2 text-sm text-stone-500">把耗时较长的事，拆成一页页可以回看的记录。</p>
          </div>
          {/* 状态筛选：紧邻标题（≥lg 同行，小屏在标题下一行） */}
          <div className="order-3 flex w-full flex-wrap items-center gap-1.5 lg:order-none lg:w-auto" role="group" aria-label="按状态筛选">
            {(
              [
                { key: 'all', label: '全部', count: statusCounts.all },
                { key: 'active', label: '进行中', count: statusCounts.active },
                { key: 'done', label: '已完成', count: statusCounts.done },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                aria-pressed={statusFilter === tab.key}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-sm border transition-colors ${
                  statusFilter === tab.key
                    ? 'bg-stone-800 text-warm-white border-stone-800 font-medium'
                    : 'bg-white text-stone-600 border-stone-200 hover:bg-stone-50'
                }`}
              >
                {tab.label}
                <span className="text-xs opacity-70">{tab.count}</span>
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => (overviewSearchOpen ? closeOverviewSearch() : setOverviewSearchOpen(true))}
              aria-label={overviewSearchOpen ? '收起搜索' : '搜索事项'}
              aria-expanded={overviewSearchOpen}
              title={overviewSearchOpen ? '收起搜索' : '搜索事项'}
              className={`inline-flex items-center justify-center p-2.5 rounded-xl border transition-colors shrink-0 ${
                overviewSearchOpen
                  ? 'bg-indigo-50 text-indigo-600 border-indigo-200'
                  : 'bg-white text-stone-500 border-stone-200 hover:bg-stone-50 hover:text-stone-700'
              }`}
            >
              <Search size={18} />
            </button>
            <button
              type="button"
              onClick={openNewMatter}
              className="inline-flex items-center justify-center gap-1.5 px-4 sm:px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors shrink-0 whitespace-nowrap"
            >
              <Plus size={17} /> 新建事项
            </button>
          </div>
        </div>

        {overviewSearchOpen && (
          <div className="relative mt-3 w-full sm:ml-auto sm:w-64 lg:w-72">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              ref={overviewSearchRef}
              type="text"
              value={overviewKeyword}
              onChange={(event) => setOverviewKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') closeOverviewSearch();
              }}
              placeholder="搜索事项名称或目标…"
              aria-label="搜索事项"
              className="w-full pl-9 pr-9 py-2.5 sm:py-2 text-base sm:text-sm border border-stone-200 rounded-lg bg-white outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {overviewKeyword && (
              <button
                type="button"
                onClick={() => {
                  setOverviewKeyword('');
                  overviewSearchRef.current?.focus();
                }}
                aria-label="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-stone-400 hover:text-stone-600 hover:bg-stone-100"
              >
                <X size={15} />
              </button>
            )}
          </div>
        )}

        {filteredMatters.length === 0 ? (
          <div className="mt-5 bg-white rounded-2xl border border-stone-100 py-16 text-center shadow-sm">
            <Flag size={32} className="mx-auto text-stone-300" />
            <p className="mt-3 text-base text-stone-400">
              {data.matters.length === 0 ? '还没有长期事项' : '没有符合条件的事项'}
            </p>
            {data.matters.length === 0 && (
              <p className="mt-1.5 text-sm text-stone-300">
                创建一个长期事项，把过程中的花销、成就与过程都记下来
              </p>
            )}
            {data.matters.length === 0 && (
              <button
                type="button"
                onClick={openNewMatter}
                className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors"
              >
                <Plus size={16} /> 新建事项
              </button>
            )}
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {filteredMatters.map((matter) => {
              const ownRecords = recordsByMatter.get(matter.id) || [];
              const counts = countByCategory(ownRecords);
              const stats = getMatterStats(matter, data.records);
              const tint = matterTint(matter.color);
              const coverId = getMatterCoverId(matter, data.records);
              const coverUrl = coverId ? displayUrls[coverId] : '';
              const isActualCover = Boolean(matter.coverImageId && coverId === matter.coverImageId);
              const menuOpen = openMenuId === matter.id;
              return (
                <article
                  key={matter.id}
                  onClick={() => navigate(`/longterm/${matter.id}`)}
                  className={`relative bg-white rounded-2xl border border-stone-100 p-5 shadow-sm hover:shadow-md transition-shadow cursor-pointer flex flex-col gap-3.5 min-w-0 ${
                    menuOpen ? 'z-20' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center text-xl shrink-0"
                      style={{ backgroundColor: tint.soft }}
                    >
                      {matter.icon}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0 pr-5">
                        <h3 className="text-base font-semibold text-stone-800 truncate">{matter.name}</h3>
                        <span
                          className="shrink-0 inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-[11px] font-medium"
                          style={{
                            backgroundColor:
                              matter.status === 'done'
                                ? 'rgb(var(--c-subtle))'
                                : 'rgb(var(--c-cat-green-soft))',
                            color:
                              matter.status === 'done'
                                ? 'rgb(var(--c-ink-3))'
                                : 'rgb(var(--c-cat-green-ink))',
                          }}
                        >
                          {matter.status === 'done' ? (
                            <Check size={11} />
                          ) : (
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: 'rgb(var(--c-cat-green-dot))' }} />
                          )}
                          {matter.status === 'done' ? '已完成' : '进行中'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-stone-500 line-clamp-2 min-h-[2.4em]">
                        {matter.goal || '还没有填写一句话目标'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setOpenMenuId(menuOpen ? null : matter.id);
                      }}
                      className="p-1 -mt-1 -mr-1.5 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 shrink-0"
                      title="更多操作"
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  </div>

                  {menuOpen && (
                    <div
                      onClick={(event) => event.stopPropagation()}
                      className="absolute right-4 top-11 w-36 bg-white rounded-xl shadow-lg border border-stone-100 py-1 z-30 text-sm"
                    >
                      <button
                        type="button"
                        onClick={() => openEditMatter(matter)}
                        className="w-full px-3 py-2 text-left text-stone-600 hover:bg-stone-50 flex items-center gap-2"
                      >
                        <Pencil size={14} className="text-stone-400" /> 编辑事项
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          toggleMatterStatus(matter);
                          setOpenMenuId(null);
                        }}
                        className="w-full px-3 py-2 text-left text-stone-600 hover:bg-stone-50 flex items-center gap-2"
                      >
                        {matter.status === 'done' ? (
                          <>
                            <CheckCircle2 size={14} className="text-stone-400" /> 重新开启
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={14} className="text-stone-400" /> 标记为已完成
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setConfirm({ kind: 'matter', matter });
                        }}
                        className="w-full px-3 py-2 text-left text-red-500 hover:bg-red-50 flex items-center gap-2"
                      >
                        <Trash2 size={14} /> 删除事项
                      </button>
                    </div>
                  )}

                  <div className="relative aspect-video rounded-xl overflow-hidden bg-stone-100">
                    {coverUrl ? (
                      <>
                        <img
                          src={coverUrl}
                          alt={`${matter.name}封面`}
                          className="w-full h-full object-cover"
                          loading="lazy"
                          decoding="async"
                        />
                        <span className="absolute right-2.5 bottom-2.5 h-[22px] px-2 rounded-full text-[11px] text-white inline-flex items-center gap-1 bg-black/50 backdrop-blur-sm">
                          {isActualCover ? '事项封面' : '最新记录图'}
                        </span>
                      </>
                    ) : (
                      <div
                        className="w-full h-full flex flex-col items-center justify-center gap-1.5"
                        style={{ backgroundColor: tint.soft }}
                      >
                        <span className="text-4xl leading-none opacity-90">{matter.icon}</span>
                        <span className="text-[11px] text-stone-500">
                          {coverId ? '封面图加载中…' : '暂未上传封面 · 自动取最新记录图'}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {matter.categories.map((category) => {
                      const style = catColor(category.color);
                      return (
                        <span
                          key={category.id}
                          className="inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[11px] font-medium"
                          style={{ backgroundColor: style.soft, color: style.ink }}
                        >
                          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.dot }} />
                          {category.name}
                          <span className="opacity-70">{counts.get(category.id) ?? 0}</span>
                        </span>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between border-t border-stone-100 pt-3 text-xs text-stone-400">
                    <span>
                      {stats.recordCount} 页记录 · 更新于 {formatShortDate(stats.lastUpdated)}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-indigo-600 font-medium">
                      进入事项 ›
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  const renderDetail = () => {
    if (!activeMatter) {
      return (
        <div className="min-h-screen bg-warm-white px-4 sm:px-6 py-6">
          <div className="max-w-6xl mx-auto">
            <Link
              to="/longterm"
              className="inline-flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-700"
            >
              <ArrowLeft size={15} /> 返回长期事项
            </Link>
            <div className="mt-4 bg-white rounded-2xl border border-stone-100 py-16 text-center shadow-sm">
              <Flag size={30} className="mx-auto text-stone-300" />
              <p className="mt-3 text-base text-stone-400">事项不存在或已被删除</p>
            </div>
          </div>
        </div>
      );
    }

    const matter = activeMatter;
    const ownRecords = recordsByMatter.get(matter.id) || [];
    const counts = countByCategory(ownRecords);
    const stats = getMatterStats(matter, data.records);
    const tint = matterTint(matter.color);
    const displayed = resolveDisplayedCategories(matter);
    const coverId = getMatterCoverId(matter, data.records);
    const coverUrl = coverId ? displayUrls[coverId] : '';

    return (
      <div className="min-h-screen bg-warm-white px-4 sm:px-6 py-6 pb-28">
        <div className="max-w-6xl mx-auto">
          {/* 面包屑 */}
          <div className="flex items-center gap-1.5 text-sm text-stone-400">
            <Link to="/longterm" className="inline-flex items-center gap-1 hover:text-stone-600 transition-colors">
              <ArrowLeft size={15} /> 长期事项
            </Link>
            <span>/</span>
            <span className="min-w-0 truncate text-stone-600 font-medium">{matter.name}</span>
          </div>

          {/* 顶部横向信息栏：窄屏时封面与标题并排、统计 2×2 排列 */}
          <section className="mt-3 bg-white rounded-2xl border border-stone-100 shadow-sm p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center gap-4">
            <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
              <div
                className="w-16 h-12 sm:w-[104px] sm:h-[78px] rounded-xl overflow-hidden shrink-0 flex items-center justify-center"
                style={{ backgroundColor: tint.soft }}
              >
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={`${matter.name}封面`}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span className="text-2xl sm:text-3xl leading-none">{matter.icon}</span>
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] flex items-center justify-center text-base sm:text-[17px] leading-none shrink-0"
                    style={{ backgroundColor: tint.soft }}
                  >
                    {matter.icon}
                  </span>
                  <h1 className="text-lg sm:text-xl font-bold text-stone-800 truncate max-w-full">{matter.name}</h1>
                  <button
                    type="button"
                    onClick={() => toggleMatterStatus(matter)}
                    title="点击切换事项状态"
                    className="shrink-0 inline-flex items-center gap-1 h-[22px] px-2 rounded-full text-[11px] font-medium transition-opacity hover:opacity-80"
                    style={{
                      backgroundColor:
                        matter.status === 'done'
                          ? 'rgb(var(--c-subtle))'
                          : 'rgb(var(--c-cat-green-soft))',
                      color:
                        matter.status === 'done'
                          ? 'rgb(var(--c-ink-3))'
                          : 'rgb(var(--c-cat-green-ink))',
                    }}
                  >
                    {matter.status === 'done' ? (
                      <Check size={11} />
                    ) : (
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: 'rgb(var(--c-cat-green-dot))' }} />
                    )}
                    {matter.status === 'done' ? '已完成' : '进行中'}
                  </button>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-stone-500 line-clamp-2">
                  {matter.goal || '还没有填写一句话目标'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-400">
                  <span>
                    开始于 <b className="font-medium text-stone-600">{formatDate(matter.createdAt)}</b>
                  </span>
                  <span>
                    最近记录 <b className="font-medium text-stone-600">{formatDate(stats.lastUpdated)}</b>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full xl:w-auto xl:shrink-0">
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 w-full sm:flex sm:flex-wrap sm:items-center sm:w-auto">
                <div className="px-0 sm:px-4 sm:border-l sm:border-stone-100 sm:first:border-l-0 sm:first:pl-0">
                  <div className="text-[11.5px] text-stone-400 whitespace-nowrap">记录页</div>
                  <div className="mt-0.5 sm:mt-1 text-lg font-semibold text-stone-800 whitespace-nowrap">
                    {stats.recordCount}
                    <span className="text-xs font-normal text-stone-400 ml-0.5">页</span>
                  </div>
                </div>
                <div className="px-0 sm:px-4 sm:border-l sm:border-stone-100">
                  <div className="text-[11.5px] text-stone-400 whitespace-nowrap">累计花销</div>
                  <div
                    className="mt-0.5 sm:mt-1 text-lg font-semibold whitespace-nowrap"
                    style={{ color: 'rgb(var(--c-cat-amber-ink))' }}
                  >
                    ¥{formatAmount(stats.totalSpend)}
                  </div>
                </div>
                <div className="px-0 sm:px-4 sm:border-l sm:border-stone-100">
                  <div className="text-[11.5px] text-stone-400 whitespace-nowrap">持续天数</div>
                  <div className="mt-0.5 sm:mt-1 text-lg font-semibold text-stone-800 whitespace-nowrap">
                    {stats.durationDays}
                    <span className="text-xs font-normal text-stone-400 ml-0.5">天</span>
                  </div>
                </div>
                <div className="px-0 sm:px-4 sm:border-l sm:border-stone-100">
                  <div className="text-[11.5px] text-stone-400 whitespace-nowrap">最近更新</div>
                  <div className="mt-0.5 sm:mt-1 text-[15px] font-semibold text-stone-800 whitespace-nowrap">
                    {formatShortDate(stats.lastUpdated)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openEditMatter(matter)}
                className="w-full sm:w-auto justify-center ml-0 sm:ml-2 inline-flex items-center gap-1.5 h-10 sm:h-9 px-3.5 rounded-xl border border-stone-200 text-sm text-stone-600 hover:bg-stone-50 transition-colors shrink-0"
              >
                <Pencil size={14} /> 编辑事项
              </button>
            </div>
          </section>

          {/* 分栏展示 + 工具栏 */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-stone-400 mr-1">分栏展示</span>
              {displayed.map((category) => {
                const style = catColor(category.color);
                return (
                  <span
                    key={category.id}
                    className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-full text-[13px] font-medium border"
                    style={{
                      backgroundColor: style.soft60,
                      borderColor: style.border,
                      color: style.ink,
                    }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.dot }} />
                    {category.name}
                    <span className="text-[11.5px] opacity-65 font-normal">{counts.get(category.id) ?? 0}</span>
                  </span>
                );
              })}
              {matter.categories.length > 3 && (
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-full text-xs text-stone-500 bg-white border border-dashed border-stone-300 hover:text-indigo-600 hover:border-indigo-300 transition-colors"
                >
                  <SlidersHorizontal size={13} />
                  调整展示分类
                  <span className="opacity-75">
                    {displayed.length} / {matter.categories.length}
                  </span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto">
              <div className="relative flex-1 min-w-[150px] xl:flex-none">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={detailKeyword}
                  onChange={(event) => setDetailKeyword(event.target.value)}
                  placeholder="搜索记录页…"
                  className="w-full xl:w-44 pl-8 pr-3 h-10 sm:h-[34px] text-sm sm:text-xs border border-stone-200 rounded-lg bg-white outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <button
                type="button"
                onClick={() => setSortOrder((order) => (order === 'desc' ? 'asc' : 'desc'))}
                title="切换记录时间排序"
                className="inline-flex items-center gap-1.5 h-10 sm:h-[34px] px-3 rounded-lg border border-stone-200 bg-white text-sm sm:text-xs text-stone-600 hover:bg-stone-50 whitespace-nowrap shrink-0"
              >
                <ArrowUpDown size={13} />
                {sortOrder === 'desc' ? '最新在前' : '最早在前'}
              </button>
              <span className="hidden xl:inline-flex items-center gap-1.5 h-[34px] px-3 rounded-lg border border-dashed border-stone-300 bg-white/60 text-xs text-stone-400 whitespace-nowrap">
                <GripVertical size={13} /> 拖拽栏头调顺序
              </span>
            </div>
          </div>

          {/* 三栏竖向时间轴（按分类分栏；窄屏纵向堆叠） */}
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 sm:gap-6 items-start">
            {displayed.map((category, columnIndex) => {
              const style = catColor(category.color);
              const rawRecords = ownRecords.filter((record) => record.categoryId === category.id);
              const keyword = detailKeyword.trim();
              const visible = keyword ? filterRecordsByKeyword(rawRecords, keyword) : rawRecords;
              const groups = groupRecordsByMonth(visible, sortOrder);
              const isDragTarget = dragOverColId === category.id && dragColId !== null && dragColId !== category.id;

              return (
                <section key={category.id} className="min-w-0">
                  {/* 栏头：可拖拽调整左右顺序 */}
                  <div
                    draggable={displayed.length > 1}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', category.id);
                      setDragColId(category.id);
                    }}
                    onDragOver={(event) => {
                      if (!dragColId) return;
                      event.preventDefault();
                      setDragOverColId(category.id);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      handleColumnDrop(category.id);
                    }}
                    onDragEnd={() => {
                      setDragColId(null);
                      setDragOverColId(null);
                    }}
                    title={displayed.length > 1 ? '按住左右拖动，调整三栏顺序' : undefined}
                    className={`h-9 px-2.5 rounded-xl border flex items-center gap-2 text-xs select-none transition-colors ${
                      displayed.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''
                    } ${dragColId === category.id ? 'opacity-55' : ''}`}
                    style={{
                      backgroundColor: style.soft55,
                      borderColor: isDragTarget ? 'rgb(var(--c-accent))' : style.border,
                    }}
                  >
                    <span className="hidden sm:inline-flex text-stone-400 shrink-0">
                      <GripVertical size={14} />
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: style.dot }} />
                    <span className="text-[12.5px] font-semibold" style={{ color: style.ink }}>
                      {category.name}
                    </span>
                    <span className="text-[11px] text-stone-400 whitespace-nowrap">第 {columnIndex + 1} 栏</span>
                    {displayed.length > 1 && (
                      <span className="ml-auto sm:ml-0 inline-flex items-center gap-0.5 sm:hidden">
                        <button
                          type="button"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            moveColumn(category.id, -1);
                          }}
                          disabled={columnIndex === 0}
                          aria-label={`将第 ${columnIndex + 1} 栏向左移动`}
                          className="p-1 rounded-md text-stone-500 hover:bg-white/70 disabled:opacity-25"
                        >
                          <ChevronLeft size={15} />
                        </button>
                        <button
                          type="button"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            moveColumn(category.id, 1);
                          }}
                          disabled={columnIndex === displayed.length - 1}
                          aria-label={`将第 ${columnIndex + 1} 栏向右移动`}
                          className="p-1 rounded-md text-stone-500 hover:bg-white/70 disabled:opacity-25"
                        >
                          <ChevronRight size={15} />
                        </button>
                      </span>
                    )}
                    <span className="ml-1 sm:ml-auto text-[11.5px] text-stone-400 whitespace-nowrap">
                      {counts.get(category.id) ?? 0} 页
                    </span>
                  </div>

                  {/* 栏内时间轴 */}
                  {groups.length === 0 ? (
                    <div className="mt-2 rounded-2xl border border-dashed border-stone-200 py-10 px-4 text-center">
                      <p className="inline-flex items-center gap-1.5 text-xs text-stone-400">
                        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.dot }} />
                        {keyword ? `没有符合条件的「${category.name}」记录` : `还没有「${category.name}」记录`}
                      </p>
                      {!keyword && (
                        <button
                          type="button"
                          onClick={() => openNewRecord(category.id)}
                          className="mt-3 inline-flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-700 font-medium"
                        >
                          <Plus size={13} /> 写一页
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="relative mt-1 pb-2">
                      <span className="absolute left-[41px] sm:left-[49px] top-2 bottom-3 w-px bg-stone-200" />
                      {groups.map((month) => (
                        <div key={month.monthKey}>
                          <div className="flex items-center gap-2 pl-[52px] sm:pl-[60px] mt-2 mb-0.5 text-[11.5px] font-semibold tracking-wide text-stone-400">
                            <span>{month.label}</span>
                            <span className="flex-1 h-px bg-stone-100" />
                          </div>
                          {month.days.map((day) => (
                            <div key={day.dateKey}>
                              <div className="relative flex items-baseline gap-2 pl-[52px] sm:pl-[60px] pt-2 pb-2.5">
                                <span
                                  className="absolute left-[41px] sm:left-[49px] top-[17px] -translate-x-1/2 w-2 h-2 rounded-full bg-stone-400 z-10"
                                  style={{ boxShadow: '0 0 0 3px rgb(var(--c-bg))' }}
                                />
                                <span className="text-base font-semibold text-stone-800">{day.dayLabel}</span>
                                <span className="text-[11.5px] text-stone-400">{day.weekday}</span>
                                <span className="ml-auto text-[11px] text-stone-400 pr-0.5">
                                  {day.records.length} 页
                                </span>
                              </div>

                              {day.records.map((record) => {
                                const recordCategory = getCategoryById(matter, record.categoryId);
                                const recordStyle = catColor(recordCategory?.color ?? 'violet');
                                const expanded = expandedId === record.id;
                                const imageIds = record.imageIds || [];
                                const visibleImages = expanded ? imageIds : imageIds.slice(0, 3);
                                const hiddenCount = imageIds.length - visibleImages.length;
                                const summary = recordSummary(record);
                                const hasContent = Boolean(summary);
                                const imageGridClass =
                                  visibleImages.length === 1
                                    ? 'grid-cols-[168px]'
                                    : visibleImages.length === 2
                                      ? 'grid-cols-2'
                                      : 'grid-cols-3';

                                return (
                                  <div
                                    key={record.id}
                                    className="relative grid grid-cols-[32px_minmax(0,1fr)] gap-x-3 sm:grid-cols-[38px_minmax(0,1fr)] sm:gap-x-[22px] pb-3.5"
                                  >
                                    <div className="text-right pt-3.5 text-[11px] sm:text-xs font-semibold text-stone-600 tabular-nums">
                                      {formatTime(record.occurredAt)}
                                    </div>
                                    <span
                                      className="absolute left-[41px] sm:left-[49px] top-[15px] -translate-x-1/2 w-4 h-4 rounded-full bg-white border-[1.5px] border-stone-300 flex items-center justify-center z-10"
                                      title={recordCategory?.name || '记录'}
                                    >
                                      <span
                                        className="w-[5px] h-[5px] rounded-full"
                                        style={{ backgroundColor: recordStyle.dot }}
                                      />
                                    </span>

                                    <article
                                      onClick={() => setExpandedId(expanded ? null : record.id)}
                                      className="min-w-0 bg-white border border-stone-100 rounded-2xl p-3 sm:p-3.5 shadow-sm hover:shadow-md transition-shadow cursor-pointer flex flex-col gap-2"
                                    >
                                      <div className="flex items-start gap-2">
                                        <span
                                          className="inline-flex items-center gap-1 h-[22px] px-2 rounded-lg text-[11.5px] font-medium shrink-0"
                                          style={{ backgroundColor: recordStyle.soft, color: recordStyle.ink }}
                                        >
                                          <span
                                            className="w-1.5 h-1.5 rounded-full"
                                            style={{ backgroundColor: recordStyle.dot }}
                                          />
                                          {recordCategory?.name || '未分类'}
                                        </span>
                                        {recordCategory?.kind === 'expense' &&
                                          record.amount !== undefined &&
                                          record.amount !== null && (
                                            <span
                                              className="ml-auto text-xs font-semibold whitespace-nowrap"
                                              style={{ color: 'rgb(var(--c-cat-amber-ink))' }}
                                            >
                                              ¥{formatAmount(record.amount)}
                                            </span>
                                          )}
                                        {record.achievement && (
                                          <span
                                            className="ml-auto min-w-0 max-w-[68%] text-right text-xs font-semibold leading-snug break-words"
                                            style={{ color: 'rgb(var(--c-cat-green-ink))' }}
                                            title={`获得成就：${record.achievement}`}
                                          >
                                            获得成就：{record.achievement}
                                          </span>
                                        )}
                                      </div>

                                      <h3 className="text-sm sm:text-[15px] font-semibold leading-snug text-stone-800 break-words">
                                        {record.title}
                                      </h3>

                                      {expanded ? (
                                        hasContent && (
                                          <div
                                            className="prose max-w-none text-sm text-stone-600 break-words"
                                            dangerouslySetInnerHTML={{ __html: record.content }}
                                          />
                                        )
                                      ) : (
                                        hasContent && (
                                          <p className="text-[13.5px] leading-[1.72] text-stone-600 break-words line-clamp-3">
                                            {summary}
                                          </p>
                                        )
                                      )}

                                      {visibleImages.length > 0 && (
                                        <div className={`grid ${imageGridClass} gap-1.5 mt-0.5`}>
                                          {visibleImages.map((imageId) => {
                                            const url = displayUrls[imageId];
                                            return (
                                              <div
                                                key={imageId}
                                                onClick={(event) => {
                                                  event.stopPropagation();
                                                  openViewer(record, imageId);
                                                }}
                                                className="relative aspect-[4/3] rounded-[9px] overflow-hidden bg-stone-100 cursor-zoom-in"
                                              >
                                                {url ? (
                                                  <img
                                                    src={url}
                                                    alt={`${record.title} 图片`}
                                                    className="w-full h-full object-cover"
                                                    loading="lazy"
                                                    decoding="async"
                                                  />
                                                ) : (
                                                  <div className="w-full h-full flex items-center justify-center text-stone-300">
                                                    <ImageOff size={20} />
                                                  </div>
                                                )}
                                                {!expanded && hiddenCount > 0 && imageId === visibleImages[visibleImages.length - 1] && (
                                                  <span className="absolute inset-0 bg-black/45 text-white text-xs font-semibold flex items-center justify-center">
                                                    +{hiddenCount}
                                                  </span>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}

                                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-t border-stone-100 pt-2 text-[11.5px] text-stone-400">
                                        <span className="mr-auto">
                                          {imageIds.length > 0 ? `${imageIds.length} 张图片` : '纯文字记录'}
                                        </span>
                                        {expanded ? (
                                          <div
                                            className="flex items-center gap-2.5"
                                            onClick={(event) => event.stopPropagation()}
                                          >
                                            <button
                                              type="button"
                                              onClick={() => setExpandedId(null)}
                                              className="inline-flex items-center gap-0.5 text-stone-400 hover:text-stone-600"
                                            >
                                              <ChevronUp size={13} /> 收起
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => openEditRecord(record)}
                                              className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-700"
                                            >
                                              <Pencil size={12} /> 编辑
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirm({ kind: 'record', record })}
                                              className="inline-flex items-center gap-1 text-red-500 hover:text-red-600"
                                            >
                                              <Trash2 size={12} /> 删除
                                            </button>
                                          </div>
                                        ) : (
                                          <span className="inline-flex items-center gap-0.5 text-indigo-600 font-medium">
                                            展开全文 <ChevronDown size={13} />
                                          </span>
                                        )}
                                      </div>
                                    </article>
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>

          {/* 隐藏分类提示 */}
          {matter.categories.length > displayed.length && (
            <p className="mt-4 text-xs text-stone-400 text-center">
              还有 {matter.categories.length - displayed.length} 个内容分类未展示，其记录仍然保留，可在「调整展示分类」中替换查看。
            </p>
          )}
        </div>

        {/* 悬浮新建记录页按钮 */}
        <button
          type="button"
          onClick={() => openNewRecord(displayed[0]?.id)}
          className="fixed right-5 sm:right-8 fab-bottom z-40 h-12 px-4 sm:px-5 rounded-full fab-accent inline-flex items-center gap-2 text-sm font-medium"
          title="新建记录页"
          aria-label="新建记录页"
        >
          <Plus size={20} />
          <span className="hidden sm:inline">新建记录页</span>
        </button>
      </div>
    );
  };

  return (
    <>
      {matterId ? renderDetail() : renderOverview()}

      {matterModalOpen && (
        <LongTermMatterModal
          key={editingMatter?.id ?? `new-${matterModalKey}`}
          matter={editingMatter}
          onUploaded={(id) => sessionUploads.current.push(id)}
          onCancel={() => closeMatterModal(true)}
          onSubmit={handleMatterSubmit}
        />
      )}

      {recordModalOpen && activeMatter && (
        <LongTermRecordModal
          key={editingRecord?.id ?? `new-${recordModalKey}`}
          matter={activeMatter}
          record={editingRecord}
          initialCategoryId={recordDefaultCategoryId}
          onUploaded={(id) => sessionUploads.current.push(id)}
          onCancel={() => closeRecordModal(true)}
          onSubmit={handleRecordSubmit}
          onDelete={editingRecord ? () => setConfirm({ kind: 'record', record: editingRecord }) : undefined}
        />
      )}

      {pickerOpen && activeMatter && (
        <LongTermCategoryPickerModal
          matter={activeMatter}
          counts={countByCategory(recordsByMatter.get(activeMatter.id) || [])}
          onCancel={() => setPickerOpen(false)}
          onSave={handleDisplaySave}
        />
      )}

      <ImageViewer
        images={viewerImages}
        initialIndex={viewerIndex}
        isOpen={viewerOpen}
        onClose={() => setViewerOpen(false)}
      />

      <ConfirmDialog
        open={confirm !== null}
        title={confirmCopy.title}
        message={confirmCopy.message}
        busy={confirmBusy}
        onConfirm={() => void runConfirm()}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
