import React, { createContext, useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createBrowserRouter,
  RouterProvider,
  Routes,
  Route,
  NavLink,
  Link,
  useNavigate,
  useLocation,
} from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { BookOpen, House, History, LogOut, Settings, Feather, ArrowUpRight } from 'lucide-react';
import { brand, type User } from '@journal/shared';
import { api, json, setCsrf, queryClient, clearDrafts, download, offline } from './lib';
import { OfflineSettings } from './offline-settings';
import { VoiceAiSettings } from './ai-settings';
import { native } from './offline-storage';
import { App as NativeApp } from '@capacitor/app';
import { ErrorText, Modal } from './components';
import { Home, Shelf, CollectionPage, EntryPage, Revisit } from './pages';
import { Editor } from './editor';
import './style.css';

export const UserContext = createContext<User>({ id: '', username: '' });
export const useUser = () => useContext(UserContext);

function Recovery({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="auth-card">
      <span className="eyebrow">A KEY TO YOUR MEMORIES</span>
      <h1>保管好这把小钥匙</h1>
      <p className="muted">
        忘记密码时，可以用恢复码找回账号。我们只展示这一次，请保存在安全的地方。
      </p>
      <code className="recovery-code">{code}</code>
      <div className="actions">
        <button
          className="button secondary"
          onClick={() =>
            void navigator.clipboard
              .writeText(code)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }
        >
          {copied ? '已复制' : '复制恢复码'}
        </button>
        <button
          className="button secondary"
          onClick={() =>
            download('账号恢复码.txt', `${brand.name}账号恢复码\n${code}\n请勿分享给他人。`)
          }
        >
          下载保存
        </button>
      </div>
      <p className="caption">使用后会生成新的恢复码，旧码立即失效。</p>
      <button className="button wide" onClick={onDone}>
        我已妥善保存，进入日记
      </button>
    </div>
  );
}

function Auth({ onAuth }: { onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register' | 'recover'>('login'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<{ user: User; recoveryCode: string } | null>(null);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const r = await api('/auth/' + mode, { method: 'POST', body: json(data) });
      setCsrf(r.csrf);
      if (r.recoveryCode) setResult(r);
      else onAuth(r.user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="auth-layout">
      <section className="auth-story">
        <Link to="/" className="brand">
          <span className="brand-mark">
            <Feather size={23} />
          </span>
          {brand.name}
          <small>READING JOURNAL</small>
        </Link>
        <div>
          <span className="eyebrow">WORDS. VOICE. YOU.</span>
          <h1>
            有些时光，
            <br />
            值得再听一次。
          </h1>
          <p>
            读一段文字，留一段声音。
            <br />
            把此刻的心情，轻轻放进日记里。
            <br />
            某一天，再与过去的自己相遇。
          </p>
          <div className="sound-art" aria-hidden="true">
            {Array.from({ length: 39 }, (_, i) => (
              <i
                key={i}
                style={{ height: 12 + Math.sin(i * 0.7) ** 2 * (i > 9 && i < 30 ? 84 : 30) }}
              />
            ))}
          </div>
        </div>
        <span className="caption">一本只属于你的阅读日记</span>
      </section>
      <section className="auth-form-wrap">
        {result ? (
          <Recovery code={result.recoveryCode} onDone={() => onAuth(result.user)} />
        ) : (
          <div className="auth-card">
            <span className="eyebrow">YOUR PRIVATE CORNER</span>
            <h2>
              {mode === 'login'
                ? '欢迎回到这里'
                : mode === 'register'
                  ? '从今天，留一点自己'
                  : '找回你的日记'}
            </h2>
            <p className="muted">
              {mode === 'login'
                ? '你的文字和声音，都在等你。'
                : mode === 'register'
                  ? '不用追赶进度，按自己的节奏记录。'
                  : '输入注册时保存的恢复码，设置新密码。'}
            </p>
            <form onSubmit={submit}>
              <label>
                用户名
                <input
                  name="username"
                  required
                  minLength={3}
                  maxLength={32}
                  autoComplete="username"
                  placeholder="你的名字或昵称"
                />
              </label>
              {mode === 'recover' && (
                <label>
                  恢复码
                  <input name="recoveryCode" required autoComplete="off" />
                </label>
              )}
              <label>
                {mode === 'recover' ? '新密码' : '密码'}
                <input
                  name="password"
                  type="password"
                  required
                  minLength={10}
                  maxLength={128}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder="至少 10 位"
                />
              </label>
              <ErrorText error={error} />
              <button className="button wide" disabled={busy}>
                {busy
                  ? '请稍候…'
                  : mode === 'login'
                    ? '走进我的日记'
                    : mode === 'register'
                      ? '创建我的日记'
                      : '重设密码'}
                <ArrowUpRight size={17} />
              </button>
            </form>
            <div className="auth-switch">
              <button
                onClick={() => {
                  setMode(mode === 'register' ? 'login' : 'register');
                  setError('');
                }}
              >
                {mode === 'register' ? '已有账号，登录' : '第一次来？创建账号'}
              </button>
              <button
                onClick={() => {
                  setMode(mode === 'recover' ? 'login' : 'recover');
                  setError('');
                }}
              >
                {mode === 'recover' ? '返回登录' : '忘记密码'}
              </button>
            </div>
            <p className="caption auth-note">私人保存 · 多设备回看 · 没有打卡压力</p>
          </div>
        )}
      </section>
    </main>
  );
}

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [settings, setSettings] = useState(false),
    [settingsTab, setSettingsTab] = useState<'data' | 'voice'>('data'),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!native) return;
    const state = NativeApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) window.dispatchEvent(new Event('journal-background'));
      else void queryClient.invalidateQueries();
    });
    const back = NativeApp.addListener('backButton', ({ canGoBack }) => {
      if (document.querySelector('[role="dialog"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      } else if (location.pathname !== '/') canGoBack ? navigate(-1) : navigate('/');
      else void NativeApp.minimizeApp();
    });
    return () => {
      void state.then((h) => h.remove());
      void back.then((h) => h.remove());
    };
  }, [location.pathname, navigate]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    const openVoice = () => {
      setSettingsTab('voice');
      setSettings(true);
    };
    window.addEventListener('open-voice-settings', openVoice);
    return () => window.removeEventListener('open-voice-settings', openVoice);
  }, []);

  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
      const waits: Promise<unknown>[] = [];
      window.dispatchEvent(new CustomEvent('discard-drafts', { detail: waits }));
      await Promise.allSettled(waits);
      await clearDrafts(user.id).catch(() => {});
      queryClient.clear();
      onLogout();
      navigate('/');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const change = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    const form = e.currentTarget;
    try {
      const r = await api('/auth/password', {
        method: 'POST',
        body: json(Object.fromEntries(new FormData(form))),
      });
      setCsrf(r.csrf);
      form.reset();
      setMessage('密码已更新，其他设备已退出登录。');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <UserContext.Provider value={user}>
      <div className="app-layout">
        <aside className="sidebar">
          <Link to="/" className="brand">
            <span className="brand-mark">
              <Feather size={22} />
            </span>
            {brand.name}
            <small>READING JOURNAL V2</small>
          </Link>
          <p className="sidebar-tagline">每一页，都是你的回声。</p>
          <nav>
            {[
              { to: '/', icon: House, label: '今日' },
              { to: '/shelf', icon: BookOpen, label: '我的书架' },
              { to: '/revisit', icon: History, label: '回望' },
            ].map(({ to, icon: Icon, label }) => (
              <NavLink key={to} to={to} end={to === '/'}>
                <Icon size={19} strokeWidth={1.6} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <div className="small-quote">
              “ 不必急着成为谁，
              <br />
              先听见自己。 ”
            </div>
            <button
              className="account-button"
              aria-label={offline ? '设置与备份' : '我的账号与设置'}
              onClick={() => setSettings(true)}
            >
              <span className="avatar">{user.username[0]}</span>
              <span>
                {user.username}
                <small>备份 · 语音与翻译</small>
              </span>
              <Settings size={17} />
            </button>
          </div>
        </aside>
        <div className="main-wrap">
          <header className="topbar">
            <span>给自己一点安静的时间</span>
            <span className="date-label">
              {new Date().toLocaleDateString('zh-CN', {
                month: 'long',
                day: 'numeric',
                weekday: 'long',
              })}
              <i />
            </span>
          </header>
          <main className="page">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/shelf" element={<Shelf />} />
              <Route path="/shelf/:id" element={<CollectionPage />} />
              <Route path="/write/:collectionId" element={<Editor key={location.pathname} />} />
              <Route path="/entries/:id/edit" element={<Editor key={location.pathname} />} />
              <Route path="/entries/:id" element={<EntryPage />} />
              <Route path="/revisit" element={<Revisit />} />
              <Route
                path="*"
                element={
                  <div className="empty">
                    <h2>这一页还没有写下</h2>
                    <Link to="/">回到首页</Link>
                  </div>
                }
              />
            </Routes>
          </main>
          <footer className="page-footer">{brand.subtitle}</footer>
        </div>
        <Modal
          open={settings}
          onOpenChange={setSettings}
          title={offline ? '日记设置' : '账号与设置'}
          description="管理备份副本、语音识别与翻译偏好"
        >
          <div className="settings-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={settingsTab === 'data'}
              className={settingsTab === 'data' ? 'active' : ''}
              onClick={() => setSettingsTab('data')}
            >
              {offline ? '日记与备份' : '账号安全'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={settingsTab === 'voice'}
              className={settingsTab === 'voice' ? 'active' : ''}
              onClick={() => setSettingsTab('voice')}
            >
              语音转写与翻译
            </button>
          </div>

          {settingsTab === 'voice' ? (
            <VoiceAiSettings />
          ) : offline ? (
            <OfflineSettings />
          ) : (
            <>
              <form onSubmit={change}>
                <label>
                  当前密码
                  <input
                    required
                    name="currentPassword"
                    type="password"
                    autoComplete="current-password"
                  />
                </label>
                <label>
                  新密码
                  <input
                    required
                    minLength={10}
                    name="password"
                    type="password"
                    autoComplete="new-password"
                  />
                </label>
                <ErrorText error={error} />
                {message && <p className="success">{message}</p>}
                <button className="button" disabled={busy}>
                  更新密码
                </button>
              </form>
              <div className="settings-logout">
                <p className="caption">退出将清理此设备的本机草稿，请先保存尚未同步的内容。</p>
                <button
                  className="button secondary"
                  onClick={() => {
                    if (window.confirm('退出并清理本机草稿？云端日记会保留。')) void logout();
                  }}
                >
                  <LogOut size={16} />
                  退出登录
                </button>
              </div>
            </>
          )}
        </Modal>
      </div>
    </UserContext.Provider>
  );
}

function App() {
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const load = () => {
    setLoading(true);
    setError('');
    api('/auth/me')
      .then((r) => {
        setCsrf(r.csrf);
        setUser(r.user);
      })
      .catch((e) => {
        if (e.status !== 401) setError(e.message);
      })
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    document.title = brand.name + ' V2 · 私人阅读日记';
    load();
    const expired = () => {
      queryClient.clear();
      setUser(null);
    };
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, []);
  if (loading)
    return (
      <div className="loading-screen">
        <Feather />
        <p>把日记轻轻翻开…</p>
      </div>
    );
  if (error)
    return (
      <div className="loading-screen">
        <ErrorText error={error} />
        <button className="button" onClick={load}>
          重新连接
        </button>
      </div>
    );
  return user ? <Shell user={user} onLogout={() => setUser(null)} /> : <Auth onAuth={setUser} />;
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <div className="loading-screen">
        <h2>这一页暂时没有打开</h2>
        <p>可以刷新重试，已保存的草稿会保留。</p>
        <button className="button" onClick={() => location.reload()}>
          重新打开
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={createBrowserRouter([{ path: '*', element: <App /> }])} />
    </QueryClientProvider>
  </ErrorBoundary>,
);
