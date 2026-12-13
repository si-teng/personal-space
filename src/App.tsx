import React, { useState, useEffect } from 'react';
import { HashRouter, Routes, Route, Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Quote, Image, BookHeart, Package, Home, Menu, X, Download, Link2, KeyRound } from 'lucide-react';
import HomePage from './pages/Home';
import { AuthProvider, useAuth } from './cloud/AuthProvider';
import LoginPage from './cloud/LoginPage';
import { BindingModal, LinkCodeBanner } from './cloud/LinkAccount';
import { PasswordModal } from './cloud/PasswordModal';
import { toLocalPhone } from './cloud/passwordReset';
import { dataExporter } from './utils/dataExporter';
import { dataImporter } from './utils/dataImporter';
import { storage } from './utils/storage';
import { StorageCleaner } from './components/StorageCleaner';
import { ThumbnailOptimizer } from './components/ThumbnailOptimizer';
import QuotesPage from './pages/Quotes';
import GalleryPage from './pages/Gallery';
import MoodPage from './pages/MoodLog';
import InventoryPage from './pages/Inventory';

const navItems = [
  { path: '/', label: '首页', icon: Home },
  { path: '/quotes', label: '语录', icon: Quote },
  { path: '/gallery', label: '画廊', icon: Image },
  { path: '/mood', label: '日志', icon: BookHeart },
  { path: '/inventory', label: '物品台账', icon: Package },
];

function Navigation() {
  const location = useLocation();
  const { user, signOut, noticeMessage, clearNotice, demoMode } = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [showImportMode, setShowImportMode] = useState(false);
  const [showBinding, setShowBinding] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const handleExport = async (mode: 'full' | 'data-only') => {
    await dataExporter.exportData(mode);
  };

  const handleSignOut = async () => {
    const message = demoMode
      ? '退出体验模式？示例数据不会保存。'
      : '确定退出登录吗？云端数据会保留，下次登录后可继续使用。';
    if (!window.confirm(message)) return;
    await signOut();
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPendingFile(file);
    setShowImportMode(true);
    e.target.value = '';
  };

  const executeImport = async (merge: boolean) => {
    if (!pendingFile) return;
    setShowImportMode(false);
    setImporting(true);
    try {
      let result;
      if (pendingFile.name.endsWith('.zip')) result = await dataImporter.importFromZip(pendingFile, merge);
      else result = await dataImporter.importFromJson(pendingFile, undefined, merge);
      if (result.success) {
        // 再兜一次同步，确保刷新前所有写入都已落到云端
        const persisted = await storage.flush();
        if (persisted.failedKeys.length > 0) {
          alert(result.message + `\n\n仍有 ${persisted.failedKeys.length} 项未同步：${persisted.error ?? '未知错误'}`);
          return;
        }
        alert(result.missingImages.length > 0 ? `导入成功，但以下图片未找到：${result.missingImages.join(', ')}` : '导入成功！');
        window.location.reload();
      } else { alert(result.message || '导入失败，请检查文件格式'); }
    } catch (error) { alert('导入失败：' + (error as Error).message); }
    finally { setImporting(false); setPendingFile(null); }
  };

  return (
    <>
    {demoMode && (
      <div className="fixed top-0 left-0 right-0 z-[60] bg-amber-50 border-b border-amber-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-9 flex items-center justify-between gap-3">
          <span className="text-[11px] sm:text-xs text-amber-800 truncate">
            体验模式：正在浏览示例数据，所有改动不会保存，刷新即还原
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
          <Link to="/" className="flex items-center gap-2 text-indigo-700 font-medium">
            <span className="text-xl">个人空间</span>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname === item.path;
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

          {/* Data Management + Account */}
          <div className="flex items-center gap-1">
          <div className="relative group">
            <button className="p-2 rounded-lg text-stone-400 hover:text-stone-600 hover:bg-stone-100 transition-colors" title="数据管理">
              <Download size={18} />
            </button>
            <div className="absolute right-0 top-full mt-1 w-40 bg-white rounded-lg shadow-lg border border-stone-100 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-20">
              <button onClick={() => handleExport('full')} disabled={importing} className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 first:rounded-t-lg disabled:opacity-50">导出完整包</button>
              <button onClick={() => handleExport('data-only')} disabled={importing} className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-50">导出数据</button>
              <label className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 cursor-pointer block">
                <input type="file" accept=".json,.zip" onChange={handleImport} disabled={importing} className="hidden" />
                {importing ? '导入中...' : '导入数据'}
              </label>
              <div className="border-t border-stone-100 py-1">
                <ThumbnailOptimizer />
                <StorageCleaner />
              </div>
            </div>
          </div>

          <div className="relative group">
            <button className="flex items-center gap-2 p-1 pr-2 rounded-full hover:bg-stone-100 transition-colors" title={user?.name || '我的账号'}>
              {user?.avatarUrl ? (
                <img src={user.avatarUrl} alt="" className="w-7 h-7 rounded-full object-cover" />
              ) : (
                <span className="w-7 h-7 rounded-full bg-indigo-100 text-indigo-700 text-xs font-medium flex items-center justify-center">
                  {(user?.name || '我').slice(0, 1)}
                </span>
              )}
            </button>
            <div className="absolute right-0 top-full mt-1 w-44 bg-white rounded-lg shadow-lg border border-stone-100 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-20">
              <div className="px-4 py-3 border-b border-stone-100">
                <p className="text-sm font-medium text-stone-700 truncate">{user?.name || '已登录'}</p>
                <p className="text-[11px] text-stone-400 mt-0.5">{demoMode ? '体验模式 · 数据不保存' : '数据已同步至云端'}</p>
              </div>
              {!demoMode && (
                <button
                  onClick={() => setShowBinding(true)}
                  className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 flex items-center gap-2"
                >
                  <Link2 size={14} className="text-stone-400" />
                  绑定微信登录
                </button>
              )}
              {!demoMode && (
                <button
                  onClick={() => setShowPassword(true)}
                  className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 flex items-center gap-2"
                >
                  <KeyRound size={14} className="text-stone-400" />
                  修改登录密码
                </button>
              )}
              <button onClick={handleSignOut} className="w-full px-4 py-2 text-left text-sm text-stone-600 hover:bg-stone-50 rounded-b-lg">退出登录</button>
            </div>
          </div>
          </div>

          {/* Mobile Menu Button */}
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="md:hidden p-2 rounded-lg text-stone-600 hover:bg-stone-100"
          >
            {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="md:hidden bg-warm-white border-b border-stone-200"
          >
            <div className="px-4 py-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = location.pathname === item.path;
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
          </motion.div>
        )}
      </AnimatePresence>
    </nav>

    {/* Cloud save error notice */}
    {noticeMessage && (
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[110] flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white border border-red-100 shadow-lg">
        <span className="text-xs text-red-600 max-w-xs">{noticeMessage}</span>
        <button onClick={clearNotice} className="text-xs text-stone-400 hover:text-stone-600">知道了</button>
      </div>
    )}

    {/* Import mode selection modal */}
    {showImportMode && (
      <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100]" onClick={() => { setShowImportMode(false); setPendingFile(null); }}>
        <div className="bg-white rounded-2xl p-6 w-80 shadow-xl mx-4" onClick={e => e.stopPropagation()}>
          <h3 className="text-lg font-semibold text-stone-800 mb-2">选择导入模式</h3>
          <p className="text-sm text-stone-500 mb-4">导入数据将如何处理原有数据？</p>
          <div className="space-y-3">
            <button onClick={() => executeImport(false)}
              className="w-full py-3 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-colors font-medium">
              覆盖导入（清空原有数据）
            </button>
            <button onClick={() => executeImport(true)}
              className="w-full py-3 border-2 border-indigo-600 text-indigo-600 rounded-xl hover:bg-indigo-50 transition-colors font-medium">
              合并导入（增加导入数据）
            </button>
            <button onClick={() => { setShowImportMode(false); setPendingFile(null); }}
              className="w-full py-2 text-stone-400 hover:text-stone-600 text-sm transition-colors">
              取消
            </button>
          </div>
        </div>
      </div>
    )}
    <BindingModal open={showBinding} onClose={() => setShowBinding(false)} />
    <PasswordModal open={showPassword} onClose={() => setShowPassword(false)} localPhone={toLocalPhone(user?.phone)} />
    </>
  );
}

function AppContent() {
  const { demoMode } = useAuth();
  // 新账号（微信登录后还没有任何记录）给出绑定码入口，避免以为数据丢了。
  const showLinkBanner = !demoMode && !storage.hasRecords();
  return (
    <div className="min-h-screen bg-warm-white">
      <Navigation />
      {showLinkBanner && (
        <div className="fixed left-0 right-0 top-16 z-40">
          <LinkCodeBanner />
        </div>
      )}
      <main className={demoMode || showLinkBanner ? 'pt-[7.75rem]' : 'pt-[5.5rem]'}>
        <AnimatePresence mode="wait">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/quotes" element={<QuotesPage />} />
            <Route path="/gallery" element={<GalleryPage />} />
            <Route path="/mood" element={<MoodPage />} />
            <Route path="/inventory" element={<InventoryPage />} />
          </Routes>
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
      <AuthGate />
    </AuthProvider>
  );
}
