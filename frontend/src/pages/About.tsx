import { STEP_IDS } from '../api/types';
import labLogo from '../assets/shenlab_logo.png';
import { store } from '../store/store';
import { useApp } from '../store/useStore';
import { Kv, stepNo } from '../components/ui';

export function About() {
  const { s, t } = useApp();
  return (
    <>
      <div className="flex flex-col gap-2" style={{ maxWidth: 780 }}>
        <span className="mut" style={{ fontSize: 12.5 }}>{t('aboutKicker')}</span>
        <h1 className="h1" style={{ fontSize: 28 }}>{t('aboutTitle')}</h1>
        <p className="sub" style={{ fontSize: 14.5 }}>{t('aboutLead')}</p>
      </div>
      <section className="card">
        <div className="ch"><span className="h2">{t('pipeline')}</span><span className="mut" style={{ fontSize: 12.5 }}>{t('pipelineNote')}</span></div>
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', padding: '14px 18px 18px' }}>
          {STEP_IDS.map((id) => (
            <button key={id} className="tile" style={{ padding: 14 }} onClick={() => (s.currentId ? store.openStep(s.currentId, id) : store.go('workflow'))}>
              <span className="no">{stepNo(id)}</span><b>{t(id)}</b><span className="mut" style={{ fontSize: 12.5 }}>{t(`${id}d` as 's1d')}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="flex flex-wrap items-start gap-4">
        <section className="card" style={{ flex: '1 1 360px' }}>
          <div className="ch"><span className="h2">{t('aboutLab')}</span></div>
          <div className="flex flex-col gap-1.5" style={{ padding: '14px 18px 18px' }}>
            <img className="logo" src={labLogo} alt="Shen Lab · Omics for Health" style={{ width: 220, height: 'auto', display: 'block', margin: '2px 0 8px' }} />
            <span>{t('school')}</span>
            <span className="mut">{t('uni')}</span>
            <p className="mut" style={{ margin: '6px 0 0' }}>{t('aboutLabBody')}</p>
          </div>
        </section>
        <section className="card" style={{ flex: '1 1 360px' }}>
          <div className="ch"><span className="h2">{t('howToCite')}</span><span style={{ flex: '1 1 auto' }} /><button className="btn q" onClick={() => store.copy(t('citation'))}>{t('copyCitation')}</button></div>
          <div className="flex flex-col gap-2" style={{ padding: '14px 18px 18px' }}>
            <span className="mut">{t('citeBody')}</span>
            <div style={{ padding: '10px 12px', borderRadius: 8, background: 'var(--color-soft)' }}>{t('citation')}</div>
          </div>
        </section>
      </div>
      <section className="card" style={{ maxWidth: 560 }}>
        <div className="ch"><span className="h2">{t('versions')}</span></div>
        <Kv k="MSI2Function">{s.env?.version ?? '—'}</Kv>
        <Kv k="msidataset">{s.tools.find((x) => x.id === 'msi')?.version ?? '—'}</Kv>
        <Kv k={t('kRef')}>{s.tools.find((x) => x.id === 'ref')?.version ?? '—'}</Kv>
      </section>
    </>
  );
}
