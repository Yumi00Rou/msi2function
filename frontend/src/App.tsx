import { ErrorBoundary } from './components/ErrorBoundary';
import { useEffect } from 'react';
import { store } from './store/store';
import { useApp } from './store/useStore';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { CommandPalette } from './components/CommandPalette';
import { Dialogs, ToastView } from './components/Dialogs';
import { Home } from './pages/Home';
import { Projects } from './pages/Projects';
import { Workflow } from './pages/workflow/Workflow';
import { Tools } from './pages/Tools';
import { Runs } from './pages/Runs';
import { Shiny, ShinyEmbed } from './pages/Shiny';
import { About } from './pages/About';
import { Help } from './pages/Help';

/** Global shortcuts (guide 11.3): Ctrl on Windows/Linux, ⌘ on macOS, plus Mac alternatives for F-keys. */
function useShortcuts(mac: boolean) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = mac ? e.metaKey : e.ctrlKey;
      const k = e.key.toLowerCase();
      const s = store.state;
      if (e.key === 'Escape') {
        if (s.palette || s.dialog || s.projMenu) { store.set({ palette: false, dialog: null, projMenu: false }); e.preventDefault(); }
        return;
      }
      if (mod && k === 'k') { e.preventDefault(); store.set({ palette: !s.palette }); return; }
      if (mod && e.key === ',') { e.preventDefault(); store.set({ dialog: { kind: 'prefs' } }); return; }
      if (mod && k === 'n') { e.preventDefault(); store.set({ dialog: { kind: 'new' } }); return; }
      if ((!mac && e.key === 'F1') || (mac && e.metaKey && e.key === '?')) { e.preventDefault(); store.go('help'); return; }
      const runStep = (!mac && e.key === 'F5' && !e.ctrlKey && !e.shiftKey) || (mac && e.metaKey && k === 'r' && !e.shiftKey);
      const runAll = (!mac && e.key === 'F5' && e.ctrlKey) || (mac && e.metaKey && e.shiftKey && k === 'r');
      const stop = (!mac && e.key === 'F5' && e.shiftKey) || (mac && e.metaKey && e.key === '.');
      if (runStep || runAll || stop) {
        e.preventDefault();
        if (stop) void store.stopRun();
        else if (runAll) void store.runAll();
        else void store.runSteps([store.selectedStep()]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mac]);
}

export default function App() {
  const { s, t } = useApp();
  const mac = s.env?.platform === 'darwin';
  useShortcuts(mac);
  useEffect(() => { void store.init(); }, []);

  const page = (() => {
    switch (s.page) {
      case 'home': return <Home />;
      case 'projects': return <Projects />;
      case 'workflow': return <Workflow />;
      case 'tools': return <Tools />;
      case 'runs': return <Runs />;
      case 'shiny': return <Shiny />;
      case 'about': return <About />;
      case 'help': return <Help />;
    }
  })();

  return (
    <div className="flex" style={{ height: '100vh', overflow: 'hidden', background: 'var(--color-bg)' }}>
      <Sidebar />
      <div className="flex min-w-0 flex-col" style={{ flex: '1 1 0', height: '100vh', overflowY: 'auto' }}>
        <Header />
        {s.shinyView && (
          <div style={{ display: s.page === 'shiny' ? 'flex' : 'none', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, padding: '12px 16px 16px' }}>
            <ShinyEmbed />
          </div>
        )}
        <main className="flex w-full flex-col gap-6" hidden={s.page === 'shiny' && !!s.shinyView} style={{ maxWidth: s.page === 'workflow' ? 1480 : 1180, margin: '0 auto', padding: s.page === 'workflow' ? '32px 32px 48px' : '52px 48px 48px' }}>
          {!s.booted && <div className="mut">{t('loading')}</div>}
          {s.bootError && <div className="alert" style={{ margin: 0 }}><b style={{ color: 'var(--color-err)' }}>{s.bootError.message}</b><span className="mut">{s.bootError.detail}</span></div>}
          {s.booted && !s.bootError && <ErrorBoundary resetKey={s.page} title={t('viewErr')} hint={t('viewErrHint')}>{page}</ErrorBoundary>}
        </main>
      </div>
      {s.palette && <CommandPalette />}
      <Dialogs />
      <ToastView />
    </div>
  );
}
