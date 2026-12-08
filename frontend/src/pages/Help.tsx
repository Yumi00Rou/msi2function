import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { PageHead } from '../components/ui';
import type { TKey } from '../i18n';

const TOPICS: { k: string; key: TKey }[] = [
  { k: 'start', key: 'gettingStarted' },
  { k: 'faq', key: 'faq' },
  { k: 'keys', key: 'shortcuts' },
];

export function Help() {
  const { s, t } = useApp();
  const mac = s.env?.platform === 'darwin';
  const topic = TOPICS.find((x) => x.k === s.helpTopic) ?? TOPICS[0];
  const m = mac ? '⌘' : 'Ctrl+';
  const keys: [string, string][] = [
    [t('help'), mac ? '⌘?' : 'F1'],
    [t('runStep'), mac ? '⌘R' : 'F5'],
    [t('runAll'), mac ? '⇧⌘R' : 'Ctrl+F5'],
    [t('stop'), mac ? '⌘.' : 'Shift+F5'],
    [t('search'), `${m}K`],
    [t('prefs'), `${m},`],
    [t('newProject'), `${m}N`],
    [t('addData'), `${m}I`],
    [t('closeDialog'), 'Esc'],
  ];
  return (
    <>
      <PageHead eyebrow={t('ebHelp')} title={t('gettingStarted')} sub={t('helpSub')} />
      <div className="flex flex-wrap items-start gap-4">
        <nav className="card" style={{ flex: '1 1 240px', maxWidth: 280, padding: 8 }} aria-label={t('contents')}>
          <div className="sh" style={{ paddingTop: 6 }}>{t('contents')}</div>
          {TOPICS.map((x, i) => (
            <button key={x.k} className={`nav ${x.k === topic.k ? 'on' : ''}`} aria-current={x.k === topic.k ? 'true' : undefined} onClick={() => store.set({ helpTopic: x.k })}>
              <span className="no">{`0${i + 1}`}</span><span className="ell">{t(x.key)}</span>
            </button>
          ))}
        </nav>
        <article className="card doc flex flex-col gap-3.5" style={{ flex: '999 1 520px', padding: '28px 36px 32px' }}>
          <h1 className="h1">{t(topic.key)}</h1>
          {topic.k === 'start' && (
            <ol style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '1px solid var(--color-line-2)' }}>
              {(['1', '2', '3', '4'] as const).map((n) => (
                <li key={n} className="flex gap-4" style={{ padding: '14px 0', borderBottom: '1px solid var(--color-line-2)' }}>
                  <span className="no" style={{ paddingTop: 2 }}>{`0${n}`}</span>
                  <div className="flex flex-col gap-1"><b>{t(`hs${n}`)}</b><p className="mut">{t(`hs${n}d`)}</p></div>
                </li>
              ))}
            </ol>
          )}
          {topic.k === 'faq' && (
            <div style={{ borderTop: '1px solid var(--color-line-2)' }}>
              {(['1', '2', '3', '4', '5'] as const).map((n) => (
                <details key={n} open={n === '2'}><summary>{t(`q${n}`)}</summary><p className="mut" style={{ padding: '0 0 14px' }}>{t(`a${n}`)}</p></details>
              ))}
            </div>
          )}
          {topic.k === 'keys' && (
            <>
              <p>{t('keysLead')}</p>
              <section className="flex flex-col" style={{ maxWidth: 480 }}>
                {keys.map(([label, key]) => (
                  <div key={label} className="flex items-center gap-2.5" style={{ minHeight: 34, borderBottom: '1px solid var(--color-line-3)', fontSize: 12.5 }}>
                    <span style={{ flex: '1 1 auto' }}>{label}</span><span className="kbd">{key}</span>
                  </div>
                ))}
              </section>
            </>
          )}
        </article>
      </div>
    </>
  );
}
