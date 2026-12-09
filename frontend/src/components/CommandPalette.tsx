import { useEffect, useMemo, useState } from 'react';
import { store } from '../store/store';
import { useApp } from '../store/useStore';

interface Cmd {
  label: string;
  key?: string;
  run: () => void;
}

export function CommandPalette() {
  const { s, t } = useApp();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const mac = s.env?.platform === 'darwin';
  const mod = mac ? '⌘' : 'Ctrl+';
  const p = store.current;

  const groups = useMemo(() => {
    const go = (pg: Parameters<typeof store.go>[0]) => () => store.go(pg);
    const g: { title: string; items: Cmd[] }[] = [
      {
        title: t('gGo'),
        items: [
          { label: t('home'), run: go('home') },
          { label: t('projects'), run: go('projects') },
          { label: t('workflow'), run: go('workflow') },
          { label: t('tools'), run: go('tools') },
          { label: t('runs'), run: go('runs') },
          { label: t('shiny'), run: go('shiny') },
          { label: t('about'), run: go('about') },
          { label: t('help'), run: go('help'), key: mac ? '⌘?' : 'F1' },
        ],
      },
      {
        title: t('gProject'),
        items: [
          { label: `${t('newProject')}…`, run: () => store.set({ dialog: { kind: 'new' } }), key: `${mod}N` },
          ...(p
            ? [
                { label: t('addData'), run: () => void store.addData(), key: `${mod}I` },
                { label: t('runStep'), run: () => void store.runSteps([store.selectedStep()]), key: mac ? '⌘R' : 'F5' },
                { label: t('runAll'), run: () => void store.runAll(), key: mac ? '⇧⌘R' : 'Ctrl+F5' },
                { label: t('stop'), run: () => void store.stopRun(), key: mac ? '⌘.' : 'Shift+F5' },
              ]
            : []),
          ...s.projects.filter((x) => x.id !== s.currentId).slice(0, 5).map((x) => ({ label: t('openProj', { n: x.name }), run: () => store.openProject(x.id) })),
        ],
      },
      {
        title: t('gApp'),
        items: [
          { label: `${t('prefs')}…`, run: () => store.set({ dialog: { kind: 'prefs' } }), key: `${mod},` },
          { label: `${t('components')}…`, run: () => store.set({ dialog: { kind: 'prefs', tab: 'components' } }) },
          { label: t('otherLang'), run: () => void store.setLang(s.lang === 'zh' ? 'en' : 'zh') },
          { label: t('adv'), run: () => void store.saveSettings({ ...s.settings, advanced: !s.settings.advanced }) },
          { label: t('shortcuts'), run: () => { store.set({ helpTopic: 'keys' }); store.go('help'); } },
        ],
      },
    ];
    const qq = q.trim().toLowerCase();
    return g.map((x) => ({ ...x, items: x.items.filter((c) => !qq || c.label.toLowerCase().includes(qq)) })).filter((x) => x.items.length);
  }, [q, s.lang, s.projects, s.currentId, s.settings, p, mac, mod, t]);

  const flat = groups.flatMap((g) => g.items);
  useEffect(() => setIdx(0), [q]);

  const run = (c?: Cmd) => {
    if (!c) return;
    store.set({ palette: false });
    c.run();
  };

  return (
    <div className="ov" onKeyDown={(e) => e.key === 'Escape' && store.set({ palette: false })}>
      <button aria-label={t('close')} onClick={() => store.set({ palette: false })} style={{ position: 'fixed', inset: 0, border: 0, background: 'transparent', cursor: 'default' }} />
      <div role="dialog" aria-modal="true" aria-label={t('search')} style={{ position: 'relative', width: 560, maxWidth: '100%', background: 'var(--color-bg)', borderRadius: 12, border: '1px solid var(--color-line)', boxShadow: '0 16px 48px rgba(0,0,0,.14)', overflow: 'hidden' }}>
        <div className="flex items-center gap-2.5" style={{ padding: '12px 14px', borderBottom: '1px solid var(--color-line-2)' }}>
          <input
            autoFocus
            aria-label={t('search')}
            placeholder={t('search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(flat.length - 1, i + 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              if (e.key === 'Enter') run(flat[idx]);
            }}
            style={{ flex: '1 1 auto', border: 0, outline: 'none', fontSize: 15, background: 'transparent' }}
          />
          <span className="kbd">Esc</span>
        </div>
        <div style={{ maxHeight: 420, overflow: 'auto', padding: 6 }}>
          {groups.map((g) => (
            <div key={g.title}>
              <div className="sh" style={{ padding: '10px 10px 4px' }}>{g.title}</div>
              {g.items.map((c) => {
                const i = flat.indexOf(c);
                return (
                  <button key={c.label} className={`mi ${i === idx ? 'on' : ''}`} onMouseEnter={() => setIdx(i)} onClick={() => run(c)}>
                    <span style={{ flex: '1 1 auto' }}>{c.label}</span>
                    <span className="mut" style={{ fontSize: 12 }}>{c.key ?? ''}</span>
                  </button>
                );
              })}
            </div>
          ))}
          {!flat.length && <div className="mut" style={{ padding: '16px 10px' }}>{t('palNone')}</div>}
        </div>
      </div>
    </div>
  );
}
