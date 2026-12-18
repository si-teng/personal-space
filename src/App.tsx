import React, { useState, useEffect, useRef, lazy, Suspense, useCallback } from 'react';
import { HashRouter, Routes, Route, Link, Navigate, useLocation } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { Image, BookHeart, Package, Home, Menu, X, Link2, KeyRound, Palette, Flag, Loader2, Check, Trash2 } from 'lucide-react';
import HomePage from './pages/Home';
import { AuthProvider, useAuth } from './cloud/AuthProvider';
import LoginPage from './cloud/LoginPage';
import { BindingModal, LinkCodeBanner } from './cloud/LinkAccount';
import { fetchLinkStatus, unlinkWechat } from './cloud/accountLinking';
import { PasswordModal } from './cloud/PasswordModal';
import { toLocalPhone } from './cloud/passwordReset';
import { ThemeProvider, useTheme } from './theme/ThemeProvider';
import ThemeSwitcherModal from './components/ThemeSwitcherModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { UserAvatar, useProfileIdentity } from './components/UserAvatar';
import { getThemeMeta } from './utils/theme';
import {
  ExportModal,
  ImportModal,
  type ImportPlanState,
} from './components/BackupModals';
import { ClearDataModal } from './components/AccountActionModals';
import { BusyOverlay, type BusyState } from './components/BusyOverlay';
import { BACKUP_MODULES, type BackupModuleId } from './utils/backupModules';
// 导出/导入依赖 jszip（约 100 KB），仅在用户真正点击时才加载
import { storage } from './utils/storage';
import { runAutoMaintenance } from './utils/maintenance';
// 路由级代码拆分：首屏只加载首页；富文本编辑器（tiptap）、日期库等随页面按需下载，
// 首包体积从约 1.2 MB 降到显著更小，且极少访问的页面不占用首屏带宽
const GalleryPage = lazy(() => import('./pages/Gallery'));
const MoodPage = lazy(() => import('./pages/MoodLog'));
const LongTermPage = lazy(() => import('./pages/LongTerm'));
const InventoryPage = lazy(() => import('./pages/Inventory'));

const navItems = [
  { path: '/', label: '首页', icon: Home },
  { path: '/gallery', label: '画廊', icon: Image },
  { path: '/mood', label: '日志', icon: BookHeart },
  { path: '/longterm', label: '长期事项', icon: Flag },
  { path: '/inventory', label: '物品台账', icon: Package },
];

function Navigation() {
  const location = useLocation();
  const { user, signOut, noticeMessage, clearNotice, demoMode } = useAuth();
  const { theme, openSwitcher } = useTheme();
  const themeMeta = getThemeMeta(theme);
  // 顶部账号栏头像与个人资料卡、作品卡片共用同一份个人资料，避免出现三种头像
  const profileIdentity = useProfileIdentity(user?.name || '我');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // 数据管理 / 账号菜单：桌面与触屏统一用点击切换，避免触屏设备无法触发 hover
  const [openNavMenu, setOpenNavMenu] = useState<'account' | null>(null);
  const navMenusRef = useRef<HTMLDivElement>(null);
  /** 导入隐藏 input（始终挂载，菜单关闭后仍能触发选文件） */
  const importInputRef = useRef<HTMLInputElement>(null);
  /** 导入 / 导出等耗时操作的全局缓冲遮罩；非空时拦截所有交互，避免重复点击 */
  const [busy, setBusy] = useState<BusyState | null>(null);
  /** 导出模块选择弹窗 */
  const [showExportModal, setShowExportModal] = useState(false);
  /** 导入计划：已读包、选中模块与每个模块的冲突策略 */
  const [importPlan, setImportPlan] = useState<ImportPlanState | null>(null);
  const [showBinding, setShowBinding] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  /** 清空数据弹窗 */
  const [showClearData, setShowClearData] = useState(false);
  /** 微信绑定状态：unknown=查询中；primary=当前账号绑定有微信；linked=当前微信账号已被绑定 */
  const [linkStatus, setLinkStatus] = useState<'primary' | 'linked' | 'none' | 'unknown'>('unknown');
  const [showUnbindConfirm, setShowUnbindConfirm] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshLinkStatus = useCallback(async () => {
    if (demoMode) {
      setLinkStatus('none');
      return;
    }
    const status = await fetchLinkStatus();
    setLinkStatus(status ?? 'none');
  }, [demoMode]);

  /** 每次展开头像菜单都重新查询绑定状态，避免绑定/解绑后显示过期状态 */
  useEffect(() => {
    if (openNavMenu === 'account') void refreshLinkStatus();
  }, [openNavMenu, refreshLinkStatus]);

  const handleUnbind = async () => {
    if (unlinking) return;
    setUnlinking(true);
    const result = await unlinkWechat();
    setUnlinking(false);
    setShowUnbindConfirm(false);
    if (!result.ok) {
      setToast(result.error || '解绑失败，请重试');
      return;
    }
    setLinkStatus('none');
    setToast('已解绑微信登录');
  };

  // 菜单展开时：点击外部或按 Esc 关闭；切换路由时也关闭
  useEffect(() => {
    if (!openNavMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (navMenusRef.current && !navMenusRef.current.contains(event.target as Node)) {
        setOpenNavMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenNavMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openNavMenu]);

  useEffect(() => {
    setOpenNavMenu(null);
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  // 子页面（如 /longterm/:id）也要保持所属顶部导航高亮
  const isNavActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname === path || location.pathname.startsWith(`${path}/`);

  const handleExport = async (moduleIds: BackupModuleId[] | 'all') => {
    if (demoMode) {
      alert('体验模式下的数据不会保存，无法导出。登录后即可使用导入导出功能。');
      return;
    }
    if (busy) return;
    setBusy({ title: '正在导出数据…', detail: '正在收集数据…', percent: 0 });
    try {
      const { dataExporter } = await import('./utils/dataExporter');
      await dataExporter.exportData(moduleIds, (progress) => {
        setBusy({ title: '正在导出数据…', detail: progress.message, percent: progress.percent });
      });
      setBusy(null);
      setToast('导出完成，已开始下载');
    } catch (error) {
      setBusy(null);
      alert('导出失败：' + (error as Error).message);
    }
  };

  const handleSignOut = async () => {
    const message = demoMode
      ? '退出体验模式？示例数据不会保存。'
      : '确定退出登录吗？云端数据会保留，下次登录后可继续使用。';
    if (!window.confirm(message)) return;
    await signOut();
  };

  const handleClearData = async (moduleIds: BackupModuleId[] | 'all') => {
    if (busy) return;
    setBusy({ title: '正在清空数据…', detail: '正在删除云端数据与图片…' });
    try {
      const { clearModules } = await import('./utils/dataClearer');
      const result = await clearModules(moduleIds);
      // 文字删除失败：本次不清图片，实时提示失败模块，用户可按提示重试
      if (result.failedKeys.length > 0) {
        const labels = result.failedModules
          .map((id) => BACKUP_MODULES.find((m) => m.id === id)?.label ?? id)
          .join('、');
        throw new Error(
          `以下模块未能清空：${labels}（${result.error ?? '网络异常'}），数据仍保留，请检查网络后重试`
        );
      }
      // 文字已清空；少数图片没删掉属于孤儿文件，后续自动维护会清理，不影响清空结果
      setToast(
        result.remainingImages > 0
          ? `数据已清空（${result.remainingImages} 张图片稍后自动清理）`
          : '数据已清空'
      );
      setBusy({ title: '数据已清空', detail: '正在刷新页面…', percent: 100 });
      window.setTimeout(() => window.location.reload(), 600);
    } catch (error) {
      setBusy(null);
      throw error;
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (demoMode) {
      alert('体验模式下的数据不会保存，无法导入。登录后即可使用导入导出功能。');
      return;
    }
    if (busy) return;
    // 解析大压缩包可能需要几秒，立即给出缓冲提示并拦截重复操作
    setBusy({ title: '正在读取备份文件…', detail: file.name });
    try {
      const { dataImporter } = await import('./utils/dataImporter');
      const { manifest, modules } = await dataImporter.inspectBackup(file);
      setBusy(null);
      if (modules.length === 0) {
        alert('无法识别的备份文件：未找到可导入的模块。请选择由本应用导出的 .zip 备份。');
        return;
      }
      setImportPlan({ file, manifest, modules });
    } catch (error) {
      setBusy(null);
      alert('读取备份文件失败：' + (error as Error).message);
    }
  };

  const executeImport = async (plan: ImportPlanState) => {
    if (busy) return;
    setBusy({ title: '正在导入数据…', detail: '正在读取备份包…', percent: 0 });
    try {
      const { dataImporter } = await import('./utils/dataImporter');
      const importPlan = plan.modules.map((id) => ({
        moduleId: id,
        strategy: plan.strategies?.[id] ?? 'merge',
      }));
      const result = await dataImporter.importFromZip(plan.file, importPlan, (progress) => {
        setBusy({ title: '正在导入数据…', detail: progress.message, percent: progress.percent });
      });
      if (result.success) {
        // 再兜一次同步，确保刷新前所有写入都已落到云端
        setBusy({ title: '正在导入数据…', detail: '正在确认云端同步…', percent: 90 });
        const persisted = await storage.flush();
        if (persisted.failedKeys.length > 0) {
          setBusy(null);
          alert(result.message + `\n\n仍有 ${persisted.failedKeys.length} 项未同步：${persisted.error ?? '未知错误'}`);
          return;
        }
        setBusy({ title: '导入完成', detail: '正在刷新页面…', percent: 100 });
        alert(
          result.missingImages.length > 0
            ? `导入成功，但以下图片未能导入：${result.missingImages.join(', ')}`
            : '导入成功！'
        );
        window.location.reload();
      } else {
        setBusy(null);
        alert(result.message || '导入失败，请检查文件格式');
      }
    } catch (error) {
      setBusy(null);
      alert('导入失败：' + (error as Error).message);
    } finally {
      setImportPlan(null);
    }
  };

  return (
    <>
    {demoMode && (
      <div className="fixed top-0 left-0 right-0 z-[60] bg-amber-50 border-b border-amber-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-9 flex items-center justify-between gap-3">
          <span className="text-[11px] sm:text-xs text-amber-800 truncate">
            <span className="sm:hidden">体验模式：示例数据不会保存</span>
            <span className="hidden sm:inline">体验模式：正在浏览示例数据，所有改动不会保存，刷新即还原</span>
          </span>
          <button
            onClick={handleSignOut}
            className="shrink-0 text-[11px] sm:text-xs font-medium text-amber-900 underline underline-offset-2 hover:text-amber-700"
          >
            退出体验
          </button>
        </div>
      </div>
    )}
    <nav className={`fixed left-0 right-0 z-50 bg-warm-white/90 backdrop-blur-sm border-b border-stone-200 ${demoMode ? 'top-9' : 'top-0'}`}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between h-16">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link to="/" className="flex items-center gap-2 text-indigo-700 font-medium shrink-0">
              <span className="text-lg sm:text-xl whitespace-nowrap">个人空间</span>
            </Link>
          </div>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = isNavActive(item.path);
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-all duration-200 ${
                    isActive
                      ? 'bg-indigo-100 text-indigo-700'
                      : 'text-stone-600 hover:bg-stone-100 hover:text-stone-800'
                  }`}
                >
                  <Icon size={18} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>

          {/* 账号菜单：数据导入导出、主题与账号操作统一收在右上角头像里 */}
          <div ref={navMenusRef} className="flex items-center gap-1">
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenNavMenu(openNavMenu === 'account' ? null : 'account')}
              className="flex items-center gap-2 p-1 pr-1 sm:pr-2 rounded-full hover:bg-stone-100 transition-colors"
              title={profileIdentity.name || '我的账号'}
              aria-label="账号菜单"
              aria-haspopup="menu"
              aria-expanded={openNavMenu === 'account'}
            >
              <UserAvatar name={profileIdentity.name} avatarUrl={profileIdentity.avatarUrl} size="sm" />
            </button>
            {openNavMenu === 'account' && (
            <div role="menu" className="absolute right-0 top-full mt-1 w-56 max-w-[calc(100vw-1rem)] bg-white rounded-xl shadow-xl border border-stone-100 py-1 z-30">
              <div className="px-4 py-3 border-b border-stone-100">
                <p className="text-sm font-medium text-stone-700 truncate">{profileIdentity.name || '已登录'}</p>
                <p className="text-[11px] text-stone-400 mt-0.5">{demoMode ? '体验模式 · 数据不保存' : '数据已同步至云端'}</p>
              </div>

              {/* 数据：导入 / 导出 */}
              <div className="py-1 border-b border-stone-100">
                <button
                  onClick={() => { setOpenNavMenu(null); setShowExportModal(true); }}
                  disabled={busy !== null}
                  className="w-full px-4 py-2.5 text-left text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-50 whitespace-nowrap"
                >
                  导出数据
                </button>
                <button
                  onClick={() => { setOpenNavMenu(null); importInputRef.current?.click(); }}
                  disabled={busy !== null}
                  className="w-full px-4 py-2.5 text-left text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-50 whitespace-nowrap"
                >
                  导入数据
                </button>
              </div>

              {/* 外观：打开主题预览与切换 */}
              <div className="py-1 border-b border-stone-100">
                <button
                  onClick={() => { setOpenNavMenu(null); openSwitcher(); }}
                  title={`当前主题：${themeMeta.name}，点击预览并切换`}
                  className="w-full px-4 py-2.5 text-left text-sm text-stone-600 hover:bg-stone-50 flex items-center gap-2 whitespace-nowrap"
                >
                  <Palette size={14} className="text-indigo-600 shrink-0" />
                  <span className="flex-1 truncate">主题 · {themeMeta.name}</span>
                </button>
              </div>

              {/* 微信绑定：未绑定显示绑定入口，已绑定显示状态并提供解绑 */}
              {!demoMode && (
                <div className="py-1 border-b border-stone-100">
                  {linkStatus === 'unknown' && (
                    <div className="px-4 py-2.5 flex items-center gap-2 text-sm text-stone-400 whitespace-nowrap">
                      <Loader2 size={14} className="animate-spin shrink-0" />
                      检查微信绑定状态…
                    </div>
                  )}
                  {linkStatus === 'none' && (
                    <button
                      onClick={() => { setOpenNavMenu(null); setShowBinding(true); }}
                      className="w-full px-4 py-2.5 text-left text-sm text-stone-600 hover:bg-stone-50 flex items-center gap-2 whitespace-nowrap"
                    >
                      <Link2 size={14} className="text-stone-400 shrink-0" />
                      绑定微信登录
                    </button>
                  )}
                  {(linkStatus === 'primary' || linkStatus === 'linked') && (
                    <div className="px-4 py-2.5 flex items-center gap-2 text-sm text-stone-600 whitespace-nowrap">
                      <Check size={14} className="text-green-600 shrink-0" />
                      <span className="flex-1">已绑定微信</span>
                      <button
                        type="button"
                        onClick={() => { setOpenNavMenu(null); setShowUnbindConfirm(true); }}
                        className="text-xs text-stone-400 hover:text-red-500 underline underline-offset-2 shrink-0 transition-colors"
                      >
                        解绑
                      </button>
                    </div>
                  )}
                  <button
                    onClick={() => { setOpenNavMenu(null); setShowPassword(true); }}
                    className="w-full px-4 py-2.5 text-left text-sm text-stone-600 hover:bg-stone-50 flex items-center gap-2 whitespace-nowrap"
                  >
                    <KeyRound size={14} className="text-stone-400 shrink-0" />
                    修改登录密码
                  </button>
                </div>
              )}

              {/* 账号安全：清空数据（需手机验证码二次认证） */}
              {!demoMode && (
                <div className="py-1 border-b border-stone-100">
                  <button
                    onClick={() => { setOpenNavMenu(null); setShowClearData(true); }}
                    className="w-full px-4 py-2.5 text-left text-sm text-stone-600 hover:bg-stone-50 flex items-center gap-2 whitespace-nowrap"
                  >
                    <Trash2 size={14} className="text-stone-400 shrink-0" />
                    清空数据
                  </button>
                </div>
              )}

              <div className="pt-1">
                <button onClick={() => { setOpenNavMenu(null); void handleSignOut(); }} className="w-full px-4 py-2.5 text-left text-sm text-stone-600 hover:bg-stone-50 rounded-b-lg whitespace-nowrap">退出登录</button>
              </div>
            </div>
            )}
          </div>
          </div>

          {/* Mobile Menu Button */}
          <button
            onClick={() => {
              setOpenNavMenu(null);
              setIsMobileMenuOpen(!isMobileMenuOpen);
            }}
            className="md:hidden p-2 -mr-1 rounded-lg text-stone-600 hover:bg-stone-100"
            aria-label={isMobileMenuOpen ? '关闭导航菜单' : '打开导航菜单'}
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation：直接渲染不做高度动画，避免动画被打断后菜单不可见 */}
      {isMobileMenuOpen && (
        <div className="md:hidden bg-warm-white border-b border-stone-200 max-h-[calc(100dvh-4rem)] overflow-y-auto shadow-lg shadow-stone-900/5">
          <div className="px-4 py-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = isNavActive(item.path);
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-indigo-100 text-indigo-700'
                      : 'text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  <Icon size={20} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </nav>

    {/* Cloud save error notice */}
    {noticeMessage && (
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[110] flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white border border-red-100 shadow-lg">
        <span className="text-xs text-red-600 max-w-xs">{noticeMessage}</span>
        <button onClick={clearNotice} className="text-xs text-stone-400 hover:text-stone-600">知道了</button>
      </div>
    )}

    {/* 导出模块选择弹窗 */}
    {showExportModal && (
      <ExportModal
        onClose={() => setShowExportModal(false)}
        onConfirm={(moduleIds) => {
          setShowExportModal(false);
          void handleExport(moduleIds);
        }}
      />
    )}

    {/* 导入模块选择弹窗 */}
    {importPlan && (
      <ImportModal
        plan={importPlan}
        onClose={() => { setImportPlan(null); }}
        onConfirm={(plan) => void executeImport(plan)}
      />
    )}

    {/* 清空数据弹窗 */}
    {showClearData && (
      <ClearDataModal
        localPhone={toLocalPhone(user?.phone)}
        onClose={() => setShowClearData(false)}
        onConfirm={handleClearData}
      />
    )}
    <BindingModal
      open={showBinding}
      onClose={() => {
        setShowBinding(false);
        void refreshLinkStatus();
      }}
    />
    <PasswordModal open={showPassword} onClose={() => setShowPassword(false)} localPhone={toLocalPhone(user?.phone)} />
    <ConfirmDialog
      open={showUnbindConfirm}
      title="解绑微信登录？"
      message={
        linkStatus === 'linked'
          ? '解绑后，当前微信账号将无法继续访问已绑定的数据，重新登录只会看到独立的空白空间。手机号账号中的数据不受影响。'
          : '解绑后，该微信账号将不能再访问当前账号的数据；当前账号中的数据不受影响，之后可重新绑定。'
      }
      confirmText="解绑"
      busy={unlinking}
      onConfirm={() => void handleUnbind()}
      onCancel={() => {
        if (!unlinking) setShowUnbindConfirm(false);
      }}
    />
    {toast && (
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[130] px-4 py-2.5 rounded-xl bg-stone-800 text-white text-xs shadow-lg whitespace-nowrap">
        {toast}
      </div>
    )}
    {/* 导入隐藏 input：始终挂载，菜单关闭后仍能触发选文件 */}
    <input ref={importInputRef} type="file" accept=".json,.zip" onChange={handleImport} className="hidden" />
    {/* 导入 / 导出缓冲遮罩：点击后立即反馈并拦截重复点击 */}
    <BusyOverlay state={busy} />
    </>
  );
}

function AppContent() {
  const { demoMode } = useAuth();
  // 新账号（微信登录后还没有任何记录）给出绑定码入口，避免以为数据丢了。
  const showLinkBanner = !demoMode && !storage.hasRecords();

  // 数据就绪后再做后台维护：补缩略图、清掉无人引用的旧副本。
  // 延后几秒启动，不与首屏渲染争带宽；节流与安全边界见 utils/maintenance。
  useEffect(() => {
    if (demoMode) return;
    const timer = window.setTimeout(() => {
      void runAutoMaintenance();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [demoMode]);

  return (
    <div className="min-h-screen app-shell">
      <Navigation />
      {showLinkBanner && (
        <div className="fixed left-0 right-0 top-16 z-40">
          <LinkCodeBanner />
        </div>
      )}
      <main className={demoMode || showLinkBanner ? 'pt-[7.75rem]' : 'pt-[5.5rem] overflow-x-clip'}>
        <AnimatePresence mode="wait">
          <Suspense
            fallback={
              <div className="flex flex-col items-center justify-center gap-3 py-24">
                <div className="w-7 h-7 rounded-full border-2 border-indigo-200 border-t-indigo-600 animate-spin" />
                <p className="text-xs text-stone-400">正在加载页面…</p>
              </div>
            }
          >
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/gallery" element={<GalleryPage />} />
              <Route path="/mood" element={<MoodPage />} />
              <Route path="/longterm" element={<LongTermPage />} />
              <Route path="/longterm/:matterId" element={<LongTermPage />} />
              <Route path="/inventory" element={<InventoryPage />} />
              {/* 已下线的旧地址（如 #/quotes）回到首页，避免空白页 */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AnimatePresence>
      </main>
    </div>
  );
}

function LoadingScreen({ label }: { label: string }) {
  return (
    <div className="min-h-screen bg-warm-white flex flex-col items-center justify-center gap-3">
      <div className="w-8 h-8 rounded-full border-2 border-indigo-200 border-t-indigo-600 animate-spin" />
      <p className="text-sm text-stone-500">{label}</p>
    </div>
  );
}

function AuthGate() {
  const { status, errorMessage, reload, signOut } = useAuth();

  if (status === 'initializing') return <LoadingScreen label="正在确认登录状态…" />;
  if (status === 'loading-data') return <LoadingScreen label="正在同步云端数据…" />;
  if (status === 'signed-out') return <LoginPage />;
  if (status === 'error') {
    return (
      <div className="min-h-screen bg-warm-white flex items-center justify-center px-4">
        <div className="w-full max-w-sm bg-white rounded-2xl border border-stone-100 p-6 text-center">
          <p className="text-sm font-medium text-stone-700 mb-1.5">云端数据加载失败</p>
          <p className="text-xs text-stone-400 mb-5 leading-relaxed break-words">
            {errorMessage || '请检查网络连接后重试'}
          </p>
          <div className="flex gap-2">
            <button onClick={reload} className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors">重试</button>
            <button onClick={() => void signOut()} className="flex-1 py-2.5 rounded-xl border border-stone-200 text-sm text-stone-600 hover:bg-stone-50 transition-colors">退出登录</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <HashRouter>
      <AppContent />
    </HashRouter>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ThemeProvider>
        <AuthGate />
        <ThemeSwitcherModal />
      </ThemeProvider>
    </AuthProvider>
  );
}
