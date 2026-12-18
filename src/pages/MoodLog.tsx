import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, SlidersHorizontal, Settings, MapPin, ImageOff, ChevronDown, ChevronUp, Pencil } from 'lucide-react';
import { format } from 'date-fns';
import { CustomMood, MoodEntry, MoodTemplate, STORAGE_KEYS } from '../types';
import { storage } from '../utils/storage';
import { imageManager } from '../utils/imageManager';
import { useThumbRefresh } from '../utils/maintenance';
import { ImageViewer } from '../components/ImageViewer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { JournalEditorModal, JournalDraft } from '../components/JournalEditorModal';
import JournalManageModal from '../components/JournalManageModal';
import { deleteMediaBatchQuietly, dedupeIds, newMediaId, resolveCoverId } from '../utils/media';
import {
  collectTags,
  countByMonth,
  formatTime,
  getWeatherOption,
  groupEntriesByMonth,
  stripHtml,
  toMonthKey,
  toPlainSummary,
} from '../utils/journal';

const DEFAULT_MOODS: CustomMood[] = [
  { id: 'happy', name: '开心', icon: '😊', color: '#f59e0b', isDefault: true },
  { id: 'neutral', name: '平静', icon: '😐', color: '#6b7280', isDefault: true },
  { id: 'sad', name: '低落', icon: '😔', color: '#3b82f6', isDefault: true },
];

const DEFAULT_TEMPLATES: MoodTemplate[] = [
  { id: '1', name: '日常记录', content: '<p>今天发生了什么事？</p><p>我的感受：</p>', isDefault: true },
  {
    id: '2',
    name: '感恩日记',
    content: '<p>今天值得感恩的三件事：</p><ul><li></li><li></li><li></li></ul>',
    isDefault: true,
  },
];

type PendingConfirm =
  | { kind: 'entry'; entry: MoodEntry }
  | { kind: 'template'; template: MoodTemplate };

/**
 * 日志页（桌面端双栏时间轴）。
 *
 * 左栏：按月浏览、标签筛选、心情筛选；右栏：按「月 → 日」分组的时间轴。
 * 写日志走右下角悬浮按钮，弹窗为居中宽屏左右分栏；全局顶部导航不变。
 * 日志的日期时间由保存时刻自动记录，界面上不提供任何修改入口。
 */
export default function MoodLog() {
  const [entries, setEntries] = useState<MoodEntry[]>([]);
  const [templates, setTemplates] = useState<MoodTemplate[]>(DEFAULT_TEMPLATES);
  const [customMoods, setCustomMoods] = useState<CustomMood[]>(DEFAULT_MOODS);

  // 筛选：月份、标签、心情、关键词
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [activeTag, setActiveTag] = useState<string>('全部');
  const [activeMood, setActiveMood] = useState<string>('全部');
  const [keyword, setKeyword] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  /** 当前展开全文的日志；同一时间只展开一条，未展开的卡片只显示 3 行摘要 */
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // 弹窗
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MoodEntry | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [manageOpen, setManageOpen] = useState(false);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // 图片地址：displayUrls 供列表（缩略图），imageUrls 供大图查看（原图）
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [displayUrls, setDisplayUrls] = useState<Record<string, string>>({});
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerImages, setViewerImages] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);
  /** 原图缺失时的提示：说明当前看到的是缩略图，并告知如何恢复 */
  const [viewerNotice, setViewerNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!viewerNotice) return;
    const timer = window.setTimeout(() => setViewerNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [viewerNotice]);

  /** 本次编辑会话内新上传、尚未提交的图片；取消时清理，否则会留下孤儿文件 */
  const sessionUploads = useRef<string[]>([]);
  /** 已经请求过签名的图片 ID，避免每次列表变更都重新签发 */
  const requestedIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    const savedEntries = storage.get<MoodEntry[]>(STORAGE_KEYS.MOOD_ENTRIES) || [];
    const savedTemplates = storage.get<MoodTemplate[]>(STORAGE_KEYS.MOOD_TEMPLATES);
    const savedCustomMoods = storage.get<CustomMood[]>(STORAGE_KEYS.CUSTOM_MOODS);

    setEntries(savedEntries);
    setTemplates(savedTemplates && savedTemplates.length > 0 ? savedTemplates : DEFAULT_TEMPLATES);
    if (savedCustomMoods) {
      const defaultIds = DEFAULT_MOODS.map((mood) => mood.id);
      setCustomMoods([...DEFAULT_MOODS, ...savedCustomMoods.filter((mood) => !defaultIds.includes(mood.id))]);
    }
  }, []);

  // 后台补完缩略图后，列表当场换成小图，无需刷新页面
  useThumbRefresh((updates) => setDisplayUrls((prev) => ({ ...prev, ...updates })));

  // 批量签发：整个列表最多 2 次请求（缩略图 1 次 + 原图 1 次）
  useEffect(() => {
    let cancelled = false;
    const allIds = new Set<string>();
    entries.forEach((entry) => (entry.imageUrls || []).forEach((id) => allIds.add(id)));
    const missing = Array.from(allIds).filter((id) => !requestedIds.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => requestedIds.current.add(id));

    void (async () => {
      try {
        const [fullMap, displayMap] = await Promise.all([
          imageManager.getImageUrls(missing),
          imageManager.getDisplayUrls(missing),
        ]);
        if (cancelled) {
          // 本次结果被丢弃时撤销标记，下一次列表变化还能重新签发
          missing.forEach((id) => requestedIds.current.delete(id));
          return;
        }
        setImageUrls((prev) => ({ ...prev, ...fullMap }));
        setDisplayUrls((prev) => {
          const next = { ...prev };
          missing.forEach((id) => {
            next[id] = displayMap[id] || fullMap[id] || prev[id] || '';
          });
          return next;
        });
      } catch {
        missing.forEach((id) => requestedIds.current.delete(id));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [entries]);

  const persistEntries = useCallback((next: MoodEntry[]) => {
    setEntries(next);
    storage.set(STORAGE_KEYS.MOOD_ENTRIES, next);
  }, []);

  const saveTemplates = useCallback((next: MoodTemplate[]) => {
    setTemplates(next);
    storage.set(STORAGE_KEYS.MOOD_TEMPLATES, next);
  }, []);

  const saveCustomMoods = useCallback((next: CustomMood[]) => {
    setCustomMoods(next);
    storage.set(STORAGE_KEYS.CUSTOM_MOODS, next.filter((mood) => !mood.isDefault));
  }, []);

  const getMoodById = useCallback(
    (id: string) => customMoods.find((mood) => mood.id === id) || DEFAULT_MOODS[1],
    [customMoods]
  );

  const months = useMemo(() => countByMonth(entries), [entries]);
  const tags = useMemo(() => collectTags(entries), [entries]);

  /** 月份 + 标签 + 关键词过滤后的结果，用于统计心情数量 */
  const baseEntries = useMemo(() => {
    let result = entries;
    if (monthFilter !== 'all') {
      result = result.filter((entry) => toMonthKey(entry.createdAt) === monthFilter);
    }
    if (activeTag !== '全部') {
      result = result.filter((entry) => (entry.tags || []).includes(activeTag));
    }
    const kw = keyword.trim().toLowerCase();
    if (kw) {
      result = result.filter(
        (entry) =>
          stripHtml(entry.content).toLowerCase().includes(kw) ||
          (entry.tags || []).some((tag) => tag.toLowerCase().includes(kw)) ||
          (entry.location || '').toLowerCase().includes(kw)
      );
    }
    return result;
  }, [entries, monthFilter, activeTag, keyword]);

  const filteredEntries = useMemo(() => {
    if (activeMood === '全部') return baseEntries;
    return baseEntries.filter((entry) => entry.mood === activeMood);
  }, [baseEntries, activeMood]);

  const moodCounts = useMemo(() => {
    const counts = new Map<string, number>();
    baseEntries.forEach((entry) => counts.set(entry.mood, (counts.get(entry.mood) ?? 0) + 1));
    return counts;
  }, [baseEntries]);

  const groups = useMemo(() => groupEntriesByMonth(filteredEntries), [filteredEntries]);

  const openNew = () => {
    sessionUploads.current = [];
    setEditingEntry(null);
    setEditorKey((key) => key + 1);
    setEditorOpen(true);
  };

  const openEdit = (entry: MoodEntry) => {
    sessionUploads.current = [];
    setEditingEntry(entry);
    setEditorKey((key) => key + 1);
    setEditorOpen(true);
  };

  /** 关闭写作弹窗；放弃编辑时清理本次新上传但未提交的文件 */
  const closeEditor = (options?: { discardUploads?: boolean }) => {
    if (options?.discardUploads) {
      const pending = sessionUploads.current;
      sessionUploads.current = [];
      const used = new Set<string>();
      entries.forEach((entry) => (entry.imageUrls || []).forEach((id) => used.add(id)));
      const orphans = pending.filter((id) => !used.has(id));
      if (orphans.length > 0) void deleteMediaBatchQuietly(orphans);
    }
    setEditorOpen(false);
    setEditingEntry(null);
  };

  /**
   * 保存日志。
   * 照片在上传阶段就已按 journal_ 前缀落地，这里只写元数据，不做二次转存，
   * 因此保存是毫秒级完成；被移除的旧照片在关窗后异步清理。
   */
  const handleSubmit = async (draft: JournalDraft) => {
    const id = editingEntry?.id ?? newMediaId('entry');
    const finalIds = dedupeIds(draft.imageIds);
    const coverId = resolveCoverId(finalIds, draft.coverId) ?? undefined;

    const next: MoodEntry = {
      id,
      content: draft.content,
      mood: draft.mood,
      templateId: draft.templateId,
      // 编辑时保留原时间；新建时记录保存时刻。界面上没有任何修改入口。
      createdAt: editingEntry?.createdAt ?? new Date().toISOString(),
      imageUrls: finalIds,
      coverImageId: coverId,
      tags: draft.tags,
      location: draft.location,
      weather: draft.weather,
    };

    const removed = editingEntry
      ? (editingEntry.imageUrls || []).filter((oldId) => !finalIds.includes(oldId))
      : [];

    persistEntries(editingEntry ? entries.map((entry) => (entry.id === id ? next : entry)) : [next, ...entries]);
    sessionUploads.current = [];
    // 立即提交，避免 300ms 防抖窗口内刷新导致这次修改丢失
    void storage.flush();
    closeEditor();
    if (removed.length > 0) void deleteMediaBatchQuietly(removed);
  };

  const deleteEntry = async (entry: MoodEntry) => {
    const nextEntries = entries.filter((item) => item.id !== entry.id);
    persistEntries(nextEntries);
    setConfirm(null);
    closeEditor();
    // 只删不再被其它日志引用的照片，避免误删共享图片
    const stillUsed = new Set<string>();
    nextEntries.forEach((item) => (item.imageUrls || []).forEach((id) => stillUsed.add(id)));
    const toDelete = (entry.imageUrls || []).filter((id) => !stillUsed.has(id));
    if (toDelete.length > 0) await deleteMediaBatchQuietly(toDelete);
  };

  const deleteTemplate = (template: MoodTemplate) => {
    saveTemplates(templates.filter((item) => item.id !== template.id));
    setConfirm(null);
  };

  const runConfirm = async () => {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      if (confirm.kind === 'entry') await deleteEntry(confirm.entry);
      else deleteTemplate(confirm.template);
    } finally {
      setConfirmBusy(false);
    }
  };

  /**
   * 打开日志原图查看器。
   * 原图签名缺失时先尝试补签，仍失败则回退到缩略图地址——只要列表能显示，
   * 点击就一定打开查看器，不再出现「点了没反应」。
   */
  const openViewer = async (entry: MoodEntry, imageId: string) => {
    const ids = entry.imageUrls || [];
    if (!ids.includes(imageId)) return;
    let fullMap = imageUrls;
    const missing = ids.filter((id) => !fullMap[id]);
    if (missing.length > 0) {
      try {
        const signed = await imageManager.getImageUrls(missing);
        if (Object.keys(signed).length > 0) {
          fullMap = { ...fullMap, ...signed };
          setImageUrls((prev) => ({ ...prev, ...signed }));
        }
      } catch {
        /* 原图补签失败：继续用缩略图打开 */
      }
    }
    // 点击查看优先使用原图；只有原图确实无法签发时才回退缩略图，并明确告知用户
    const items = ids
      .map((id) => ({ id, url: fullMap[id] || displayUrls[id] }))
      .filter((item): item is { id: string; url: string } => Boolean(item.url));
    if (items.length === 0) {
      setViewerNotice('这条日志的照片文件已无法读取，暂时无法打开查看。');
      return;
    }
    const targetIndex = items.findIndex((item) => item.id === imageId);
    if (targetIndex < 0) {
      // 选中的正是原图与缩略图都缺失的那一张：明确提示，不能静默跳去打开别的照片
      setViewerNotice('这张照片的原图与缩略图均已不在云端，无法打开查看；可在编辑日志时移除后重新上传。');
      return;
    }
    setViewerNotice(
      fullMap[imageId]
        ? null
        : '这张照片的原图文件已不在云端，当前显示的是缩略图（最长边 480px）。如需高清原图，请在编辑日志时重新上传。'
    );
    setViewerImages(items.map((item) => item.url));
    setViewerIndex(targetIndex);
    setViewerOpen(true);
  };

  const handleExportCSV = () => {
    const rows = filteredEntries.map((entry) => ({
      id: entry.id,
      content: stripHtml(entry.content),
      mood: getMoodById(entry.mood).name,
      templateId: entry.templateId || '',
      createdAt: entry.createdAt,
      tags: (entry.tags || []).join('|'),
      location: entry.location || '',
      weather: entry.weather || '',
    }));
    const csv = storage.exportToCSV(rows);
    if (!csv) return;
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }));
    anchor.download = `journal-${format(new Date(), 'yyyy-MM-dd')}.csv`;
    anchor.click();
  };

  const handleImportCSV = (file: File) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = (event.target?.result as string) || '';
      const lines = text.split('\n').filter((line) => line.trim());
      if (lines.length < 2) return;
      const headers = lines[0].split(',').map((header) => header.trim());
      const imported: MoodEntry[] = [];

      for (let i = 1; i < lines.length; i++) {
        const values = lines[i].split(',').map((value) => value.trim().replace(/^"|"$/g, ''));
        const row: Record<string, string> = {};
        headers.forEach((header, index) => {
          row[header] = values[index] ?? '';
        });
        if (!row.content) continue;

        // 导入文件里写的是心情名，这里换回心情 ID；找不到就落到默认心情
        const matchedMood = customMoods.find((mood) => mood.name === row.mood || mood.id === row.mood);
        imported.push({
          id: row.id || `${Date.now()}_${i}`,
          content: `<p>${row.content}</p>`,
          mood: matchedMood?.id || 'happy',
          templateId: row.templateId || undefined,
          createdAt: row.createdAt || new Date().toISOString(),
          tags: row.tags ? row.tags.split('|').map((tag) => tag.trim()).filter(Boolean) : [],
          location: row.location || undefined,
          weather: row.weather || undefined,
        });
      }

      if (imported.length > 0) persistEntries([...imported, ...entries]);
    };
    reader.readAsText(file);
  };

  const confirmCopy = (() => {
    if (!confirm) return { title: '', message: undefined as string | undefined };
    if (confirm.kind === 'entry') {
      const photoCount = (confirm.entry.imageUrls || []).length;
      return {
        title: '删除这条日志？',
        message:
          photoCount > 0
            ? `日志正文与 ${photoCount} 张照片都会被删除，无法恢复。`
            : '日志正文与心情记录会被删除，无法恢复。',
      };
    }
    return {
      title: `删除模板「${confirm.template.name}」？`,
      message: '只删除模板本身，已用该模板写完的日志不受影响。',
    };
  })();

  return (
    <div className="min-h-screen bg-warm-white px-4 sm:px-6 py-6">
      <div className="max-w-6xl mx-auto">
        {/* 页面标题区：搜索结果计数、搜索、筛选、管理（按月份筛选统一放在左侧「按月浏览」） */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <h1 className="text-2xl sm:text-3xl font-bold text-stone-800">日志</h1>
          <span className="text-sm text-stone-400">
            {filteredEntries.length}/{entries.length} 条
          </span>

          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜索日志…"
                className="w-44 sm:w-56 pl-9 pr-3 py-2 text-sm border border-stone-200 rounded-lg bg-white outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen((open) => !open)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm border rounded-lg transition-colors ${
                sidebarOpen
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-600'
                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
              }`}
              title="显示或收起筛选栏"
            >
              <SlidersHorizontal size={15} /> 筛选
            </button>
            <button
              type="button"
              onClick={() => setManageOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm border border-stone-200 rounded-lg bg-white text-stone-600 hover:bg-stone-50"
            >
              <Settings size={15} /> 管理
            </button>
          </div>
        </div>

        {/*
          flex 而不是固定两列 grid：筛选栏收起时主区（flex-1）自然占满整行。
          此前用 lg:grid-cols-[226px_minmax(0,1fr)]，收起后左列仍占 226px，
          卡片被挤成窄条、右侧大片留白。
        */}
        <div className="flex flex-col lg:flex-row gap-8 items-start">
          {/* 左栏：按月浏览 / 标签筛选 / 心情筛选（参考首页 28% 比例） */}
          {sidebarOpen && (
            <aside className="w-full lg:w-[28%] lg:shrink-0 space-y-4 lg:sticky lg:top-24 min-w-0">
              <section className="bg-white rounded-2xl border border-stone-100 p-5 shadow-sm">
                <h2 className="text-sm font-medium text-stone-400 mb-3">按月浏览</h2>
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => setMonthFilter('all')}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
                      monthFilter === 'all'
                        ? 'bg-indigo-50 text-indigo-700 font-medium'
                        : 'text-stone-600 hover:bg-stone-50'
                    }`}
                  >
                    <span>所有日志</span>
                    <span className="text-xs text-stone-400">{entries.length}</span>
                  </button>
                  {months.map((month) => (
                    <button
                      key={month.monthKey}
                      type="button"
                      onClick={() => setMonthFilter(month.monthKey)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
                        monthFilter === month.monthKey
                          ? 'bg-indigo-50 text-indigo-700 font-medium'
                          : 'text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      <span>{month.label}</span>
                      <span className="text-xs text-stone-400">{month.count}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="bg-white rounded-2xl border border-stone-100 p-5 shadow-sm">
                <h2 className="text-sm font-medium text-stone-400 mb-3">标签筛选</h2>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveTag('全部')}
                    className={`px-3 py-1.5 rounded-full text-sm transition-colors ${
                      activeTag === '全部'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    全部
                  </button>
                  {tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveTag(tag)}
                      className={`px-3 py-1.5 rounded-full text-sm transition-colors ${
                        activeTag === tag
                          ? 'bg-indigo-600 text-white'
                          : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </section>

              <section className="bg-white rounded-2xl border border-stone-100 p-5 shadow-sm">
                <h2 className="text-sm font-medium text-stone-400 mb-3">心情筛选</h2>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveMood('全部')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm transition-colors ${
                      activeMood === '全部'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                    }`}
                  >
                    <span>全部心情</span>
                    <span className={`text-xs tabular-nums ${activeMood === '全部' ? 'text-indigo-100' : 'text-stone-400'}`}>
                      {baseEntries.length}
                    </span>
                  </button>
                  {customMoods.map((mood) => {
                    const selected = activeMood === mood.id;
                    return (
                      <button
                        key={mood.id}
                        type="button"
                        onClick={() => setActiveMood(mood.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm transition-colors ${
                          selected
                            ? 'bg-indigo-600 text-white'
                            : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                        }`}
                      >
                        <span>{mood.icon}</span>
                        <span>{mood.name}</span>
                        <span className={`text-xs tabular-nums ${selected ? 'text-indigo-100' : 'text-stone-400'}`}>
                          {moodCounts.get(mood.id) ?? 0}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </aside>
          )}

          {/* 右栏：时间轴主区 */}
          <section className="w-full flex-1 min-w-0">
            {groups.length === 0 ? (
              <div className="bg-white rounded-2xl border border-stone-100 py-16 text-center shadow-sm">
                <p className="text-4xl mb-3">📔</p>
                <p className="text-base text-stone-400">
                  {entries.length === 0 ? '还没有日志记录' : '没有符合条件的日志'}
                </p>
                {entries.length === 0 && (
                  <p className="text-sm text-stone-300 mt-1.5">点击右下角的按钮写下第一篇</p>
                )}
              </div>
            ) : (
              groups.map((month) => (
                <div key={month.monthKey} className="mb-8">
                  <h2 className="text-lg font-bold text-stone-700 mb-3">{month.label}</h2>

                  {month.days.map((day) => (
                    <div
                      key={day.dateKey}
                      className="grid grid-cols-[52px_20px_minmax(0,1fr)] gap-x-3 mb-4"
                    >
                      {day.entries.map((entry, index) => {
                        const mood = getMoodById(entry.mood);
                        const template = templates.find((item) => item.id === entry.templateId);
                        const imageIds = entry.imageUrls || [];
                        const weatherOption = getWeatherOption(entry.weather);
                        const count = imageIds.length;
                        const expanded = expandedId === entry.id;
                        const summary = toPlainSummary(entry.content);
                        // 折叠态只显示前 3 张照片；展开后显示全部
                        const visibleImages = expanded ? imageIds : imageIds.slice(0, 3);
                        const hiddenCount = count - visibleImages.length;
                        const imageGridClass =
                          visibleImages.length === 1
                            ? 'grid-cols-1'
                            : visibleImages.length === 2
                              ? 'grid-cols-2'
                              : 'grid-cols-3';
                        const hasMore = summary.length > 64 || count > 3;

                        return (
                          <React.Fragment key={entry.id}>
                            {/* 日期列：只在当天第一条显示 */}
                            <div className="text-right pt-4">
                              {index === 0 && (
                                <>
                                  <div className="text-2xl font-semibold text-stone-800 leading-none">
                                    {day.day}
                                  </div>
                                  <div className="text-sm text-stone-400 mt-1.5">{day.weekday}</div>
                                </>
                              )}
                            </div>

                            {/* 时间线：竖线 + 心情色圆点 */}
                            <div className="relative flex justify-center">
                              <span className="absolute left-1/2 -translate-x-1/2 top-0 bottom-0 w-px bg-stone-200" />
                              <span
                                className="relative z-10 mt-5 w-2.5 h-2.5 rounded-full ring-4 ring-warm-white"
                                style={{ backgroundColor: mood.color }}
                                title={mood.name}
                              />
                            </div>

                            {/* 卡片：不加入场动画——列表重渲染会让动画反复重启，卡片长期停在半透明状态 */}
                            <article
                              onClick={() => setExpandedId(expanded ? null : entry.id)}
                              className="mb-4 bg-white rounded-2xl border border-stone-100 p-5 shadow-sm hover:shadow-md transition-shadow cursor-pointer min-w-0"
                            >
                              <div className="flex items-center gap-2.5 mb-2">
                                <span className="text-base font-semibold text-stone-800">
                                  {formatTime(entry.createdAt)}
                                </span>
                                <span className="text-sm text-stone-500">
                                  {mood.icon} {mood.name}
                                </span>
                                {template && (
                                  <span className="ml-auto text-sm text-stone-400 truncate">
                                    《{template.name}》
                                  </span>
                                )}
                              </div>

                              {expanded ? (
                                <div
                                  className="prose max-w-none text-base text-stone-700 break-words"
                                  dangerouslySetInnerHTML={{ __html: entry.content }}
                                />
                              ) : (
                                <p className="text-base leading-7 text-stone-700 break-words line-clamp-3">
                                  {summary}
                                </p>
                              )}

                              {count > 0 && (
                                <div className={`grid ${imageGridClass} gap-2.5 mt-3`}>
                                  {visibleImages.map((imageId, imageIndex) => {
                                    const url = displayUrls[imageId];
                                    return (
                                      <div
                                        key={imageId}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          void openViewer(entry, imageId);
                                        }}
                                        className="relative aspect-[4/3] rounded-xl overflow-hidden bg-stone-100 cursor-zoom-in"
                                      >
                                        {url ? (
                                          <img
                                            src={url}
                                            alt={`日志照片 ${imageIndex + 1}`}
                                            className="w-full h-full object-cover"
                                            loading="lazy"
                                            decoding="async"
                                          />
                                        ) : (
                                          <div className="w-full h-full flex items-center justify-center text-stone-300">
                                            <ImageOff size={22} />
                                          </div>
                                        )}
                                        {!expanded && hiddenCount > 0 && imageIndex === visibleImages.length - 1 && (
                                          <span className="absolute inset-0 bg-black/50 text-white text-xl font-semibold flex items-center justify-center">
                                            +{hiddenCount}
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {(entry.tags || []).length > 0 && (
                                <div className="flex flex-wrap gap-2 mt-3">
                                  {(entry.tags || []).map((tag) => (
                                    <span
                                      key={tag}
                                      className="px-3 py-1 rounded-full border border-stone-200 text-sm text-stone-600"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {(entry.location || weatherOption || count > 0) && (
                                <div className="flex flex-wrap items-center gap-3 mt-3 text-sm text-stone-400">
                                  {entry.location && (
                                    <span className="inline-flex items-center gap-1">
                                      <MapPin size={14} /> {entry.location}
                                    </span>
                                  )}
                                  {weatherOption && (
                                    <span>
                                      {weatherOption.icon} {weatherOption.label}
                                    </span>
                                  )}
                                  {count > 0 && <span>{count} 张照片</span>}
                                </div>
                              )}

                              {expanded ? (
                                <div
                                  className="flex items-center justify-between mt-4 pt-3 border-t border-stone-100"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    onClick={() => setExpandedId(null)}
                                    className="inline-flex items-center gap-1 text-sm text-stone-400 hover:text-stone-600"
                                  >
                                    <ChevronUp size={15} /> 收起
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEdit(entry)}
                                    className="inline-flex items-center gap-1.5 text-sm text-indigo-600 hover:text-indigo-700"
                                  >
                                    <Pencil size={14} /> 编辑
                                  </button>
                                </div>
                              ) : (
                                hasMore && (
                                  <div className="mt-3 inline-flex items-center gap-1 text-sm text-stone-400">
                                    <ChevronDown size={15} /> 点击展开全文
                                  </div>
                                )
                              )}
                            </article>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ))
            )}
          </section>
        </div>
      </div>

      {/* 悬浮写日志按钮：固定定位，不改动全局导航 */}
      <button
        type="button"
        onClick={openNew}
        className="fixed right-5 sm:right-8 fab-bottom z-40 w-14 h-14 rounded-full fab-accent flex items-center justify-center"
        title="写日志"
        aria-label="写日志"
      >
        <Plus size={24} />
      </button>

      {editorOpen && (
        <JournalEditorModal
          key={editingEntry?.id ?? `new-${editorKey}`}
          entry={editingEntry}
          moods={customMoods}
          templates={templates}
          availableTags={tags}
          onUploaded={(id) => sessionUploads.current.push(id)}
          onCancel={() => closeEditor({ discardUploads: true })}
          onSubmit={handleSubmit}
          onOpenMoodManager={() => setManageOpen(true)}
          onDelete={editingEntry ? () => setConfirm({ kind: 'entry', entry: editingEntry }) : undefined}
        />
      )}

      {manageOpen && (
        <JournalManageModal
          moods={customMoods}
          onMoodsChange={saveCustomMoods}
          templates={templates}
          onTemplatesChange={saveTemplates}
          onDeleteTemplate={(template) => setConfirm({ kind: 'template', template })}
          onExportCSV={handleExportCSV}
          onImportCSV={handleImportCSV}
          onClose={() => setManageOpen(false)}
        />
      )}

      {viewerNotice && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[80] w-max max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-xl bg-stone-800/95 text-white text-xs leading-relaxed text-center shadow-lg">
          {viewerNotice}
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
        title={confirmCopy.title}
        message={confirmCopy.message}
        busy={confirmBusy}
        onConfirm={() => void runConfirm()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
