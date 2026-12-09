import { Database, FileArchive, KeyRound, Terminal } from 'lucide-react';
import type { Tool } from '../api/types';
import { isHFURL, store } from '../store/store';
import { useApp } from '../store/useStore';
import { Bar, Status, fmtBytes, pctText } from './ui';

/** Preferences → Components: the analysis environment and the reference resources. */
export function Components() {
  const { s, t } = useApp();
  const src = s.settings.referenceSource ?? '';
  const hf = s.hfToken;
  const rows = s.tools.filter((x) => x.kind !== 'shiny');
  const status = (x: Tool): [string, string] => {
    const j = s.toolJobs[x.id];
    if (j) return ['running', j.kind === 'uninstall' ? t('removing') : j.phase ? t(`phase_${j.phase}`) : t('installing')];
    if (!x.installed) return ['off', t('notInstalled')];
    if (x.updateAvailable) return ['ready', t('updateAvail')];
    return ['done', t('installed')];
  };
  return (
    <div className="flex flex-col">
      {rows.map((x) => {
        const j = s.toolJobs[x.id];
        const [cls, label] = status(x);
        return (
          <div key={x.id} className="comp">
            <span className="tile-ic">{x.id === 'msi' ? <Terminal /> : <Database />}</span>
            <div className="min-w-0" style={{ flex: '1 1 auto' }}>
              <div className="flex flex-wrap items-center gap-2.5">
                <b>{t(`tool_${x.id}`)}</b>
                <Status status={cls} label={label} />
              </div>
              <div className="mut" style={{ fontSize: 12.5, marginTop: 3 }}>
                {x.installed ? `${x.version ?? '—'} · ${fmtBytes(x.bytes)}` : t(x.id === 'msi' ? 'compMsiD' : 'compRefD')}
              </div>
              {x.id === 'ref' && !x.installed && !j && (
                <div className="mut flex flex-wrap items-center gap-x-3 gap-y-1" style={{ fontSize: 12.5, marginTop: 4 }}>
                  <span className="flex items-center gap-1.5"><FileArchive style={{ width: 13, height: 13 }} />{src ? (isHFURL(src) ? 'Hugging Face' : src.split(/[\\/]/).pop()) : t('notSet')}</span>
                  {isHFURL(src) && <span className="flex items-center gap-1.5"><KeyRound style={{ width: 13, height: 13 }} />{hf?.set ? hf.hint : t('hfNone')}</span>}
                  <button className="tbtn" style={{ fontSize: 12.5 }} onClick={() => void store.chooseReferencePack()}>{t('chooseFile')}</button>
                </div>
              )}
              {j && j.kind === 'install' && (
                <div className="flex items-center gap-2" style={{ marginTop: 6 }}>
                  <Bar pct={j.fraction * 100} width={160} />
                  <span className="mut" style={{ fontSize: 12 }}>{pctText(j.fraction)}</span>
                </div>
              )}
            </div>
            <div className="flex flex-none gap-1.5">
              {j ? (
                j.kind === 'install' && <button className="btn sm" onClick={() => void store.cancelToolJob(x.id)}>{t('cancel')}</button>
              ) : x.installed ? (
                <>
                  {x.updateAvailable && <button className="btn sm p" onClick={() => void store.installTool(x.id)}>{t('update')}</button>}
                  <button className="btn sm" onClick={() => store.set({ dialog: { kind: 'uninstall', toolId: x.id } })}>{t('uninstall')}</button>
                </>
              ) : (
                <button className="btn sm p" onClick={() => void store.installTool(x.id)}>{t('install')}</button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
