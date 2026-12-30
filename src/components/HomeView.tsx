import { useSignal } from '@preact/signals';
import { Icon } from './Ribbon';
import { relativeTime, sortRecent, type RecentFile } from '../recentFiles';
import { TEMPLATES, type Template } from '../core/templates';
import { recordLabel, type WorkspaceRecord } from '../session';

export interface HomeProps {
  hasDocument: boolean;
  documentName: string;
  unsaved: boolean;
  variables: number;
  files: RecentFile[];
  /** Unsaved new workspaces, newest first. */
  temporary: WorkspaceRecord[];
  onOpenTemporary(record: WorkspaceRecord): void;
  onDeleteTemporary(record: WorkspaceRecord): void;
  /** Desktop only: show the folder holding the temporary copies. */
  onShowFolder?(): void;
  startOnHome: boolean;
  onStartOnHome(value: boolean): void;
  onBack(): void;
  onBlank(): void;
  onTemplate(template: Template): void;
  onBrowse(): void;
  onImportCsv(): void;
  onOpen(file: RecentFile): void;
  onPin(file: RecentFile): void;
  onRemove(file: RecentFile): void;
}

/** Office-style start page: new (blank or from a template), open, and recent/pinned documents. */
export function HomeView(props: HomeProps) {
  const view = useSignal<'home' | 'new' | 'temporary'>('home');
  const tab = useSignal<'recent' | 'pinned'>('recent');
  const menu = useSignal<string | null>(null);
  const sorted = sortRecent(props.files);
  const visible = tab.value === 'pinned' ? sorted.filter((file) => file.pinned) : sorted;
  const templates = view.value === 'home' ? TEMPLATES.slice(0, 3) : TEMPLATES;
  const temporaryRow = (record: WorkspaceRecord) => (
    <div class="recent-row" key={record.id}>
      <button class="recent-document" onClick={() => props.onOpenTemporary(record)}><Icon name="text" size={18} /><span><strong>{recordLabel(record)}</strong><small>{record.hasFile ? 'Changes not saved to the file' : `Not saved to a file · ${record.text.trim().split('\n')[0].slice(0, 48)}`}</small></span></button>
      <span class="recent-date" title={new Date(record.updated).toLocaleString()}>{relativeTime(record.updated)}</span>
      <div class="recent-actions" onClick={(event) => event.stopPropagation()}>
        <button aria-label={`Delete ${recordLabel(record)}`} title="Delete" onClick={() => { if (window.confirm(`Delete ${recordLabel(record)}? It is not saved anywhere else.`)) props.onDeleteTemporary(record); }}>×</button>
      </div>
    </div>
  );
  // Recent mixes files and temporary workspaces by when they were last used; pinned files stay on top.
  const rows = [
    ...visible.map((file) => ({ at: file.accessed, pinned: file.pinned, file, record: null })),
    ...(tab.value === 'recent' ? props.temporary.slice(0, 12).map((record) => ({ at: record.updated, pinned: false, file: null, record })) : []),
  ].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at);

  return (
    <section class="home-view" aria-labelledby="home-title" onClick={() => { if (menu.value) menu.value = null; }}>
      <aside class="home-rail">
        <nav aria-label="Home navigation">
          <button aria-current={view.value === 'home' ? 'page' : undefined} onClick={() => { view.value = 'home'; }}><Icon name="home" size={16} /> Home</button>
          <button aria-current={view.value === 'new' ? 'page' : undefined} onClick={() => { view.value = 'new'; }}><Icon name="plus" size={16} /> New</button>
          <button aria-current={view.value === 'temporary' ? 'page' : undefined} onClick={() => { view.value = 'temporary'; }}><Icon name="text" size={16} /> New workspaces</button>
          <button onClick={props.onBrowse}><Icon name="open" size={16} /> Open</button>
          <button onClick={props.onImportCsv}><Icon name="csvin" size={16} /> Import CSV</button>
        </nav>
        <div class="home-version" title="Sailway version">Sailway v{__APP_VERSION__}</div>
        <label class="home-startup"><input type="checkbox" checked={props.startOnHome} onChange={(event) => props.onStartOnHome(event.currentTarget.checked)} /> Show on startup</label>
      </aside>
      <div class="home-content">
        <header class="home-heading">
          {view.value === 'new' && <p>SAILWAY</p>}
          <h1 id="home-title">{view.value === 'home' ? 'Sailway' : view.value === 'temporary' ? 'New workspaces' : 'New workspace'}{view.value === 'home' && <span class="home-version-badge">v{__APP_VERSION__}</span>}</h1>
        </header>
        {view.value === 'temporary' && (
          <div class="recent-section">
            <p class="temporary-note">New workspaces are kept here automatically until you save them to a file.</p>
            {props.onShowFolder && <button class="home-link" onClick={props.onShowFolder}>Show folder →</button>}
            {props.temporary.length === 0
              ? <div class="recent-empty"><strong>Nothing here yet</strong><span>A new workspace appears once you type in it and open another.</span></div>
              : <div class="recent-list">{props.temporary.map(temporaryRow)}</div>}
          </div>
        )}
        {view.value !== 'temporary' && <>
        <div class="home-section-heading">
          <h2>{view.value === 'home' ? 'New' : 'Templates'}</h2>
          {view.value === 'home' && <button class="home-link" onClick={() => { view.value = 'new'; }}>More templates →</button>}
        </div>
        <div class="template-gallery">
          <button class="template-card" onClick={props.onBlank}>
            <span class="template-image template-blank"><Icon name="plus" size={30} /></span>
            <strong>Blank workspace</strong><small>Start with an empty page</small>
          </button>
          {templates.map((template) => (
            <button class="template-card" key={template.id} onClick={() => props.onTemplate(template)}>
              <span class={`template-image template-${template.accent}`}>
                <span class="template-formula">{{ energy: '½mv²', motion: 'y(t)', finance: 'A(1+r)ⁿ', circle: 'sin²+cos²' }[template.accent]}</span>
                <span class="template-chart"><i /><i /><i /><i /><i /></span>
              </span>
              <strong>{template.title}</strong>
              <small>{view.value === 'new' ? template.description : template.category}</small>
            </button>
          ))}
        </div>
        {view.value === 'home' && (
          <div class="recent-section">
            <div class="home-tabs" role="tablist" aria-label="Document lists">
              <button role="tab" aria-selected={tab.value === 'recent'} onClick={() => { tab.value = 'recent'; menu.value = null; }}>Recent</button>
              <button role="tab" aria-selected={tab.value === 'pinned'} onClick={() => { tab.value = 'pinned'; menu.value = null; }}>Pinned</button>
            </div>
            {props.hasDocument && tab.value === 'recent' && (
              <button class="recent-row recent-current" onClick={props.onBack}>
                <span class="recent-document"><Icon name="text" size={18} /><span><strong>{props.documentName}{props.unsaved ? ' •' : ''}</strong><small>Open now · {props.variables} variables</small></span></span>
                <span class="recent-date">Continue →</span>
              </button>
            )}
            {rows.length === 0 ? (
              <div class="recent-empty"><strong>{tab.value === 'pinned' ? 'No pinned workspaces yet' : 'Your recent workspaces will appear here'}</strong><span>{tab.value === 'pinned' ? 'Pin a recent workspace to keep it here.' : 'Open or save a .sail file to start the list.'}</span></div>
            ) : (
              <div class="recent-list">
                <div class="recent-list-heading"><span>Name</span><span>Last modified</span><span /></div>
                {rows.map(({ file, record }) => record ? temporaryRow(record) : file && (
                  <div class="recent-row" key={file.id}>
                    <button class="recent-document" onClick={() => props.onOpen(file)}><Icon name="text" size={18} /><span><strong>{file.name}</strong><small>{file.reopenable ? 'Saved on this computer' : 'Browser file — open it again to relink'}</small></span></button>
                    <span class="recent-date" title={new Date(file.modified).toLocaleString()}>{relativeTime(file.modified)}</span>
                    <div class="recent-actions" onClick={(event) => event.stopPropagation()}>
                      <button aria-label={`${file.pinned ? 'Unpin' : 'Pin'} ${file.name}`} title={file.pinned ? 'Unpin' : 'Pin'} class={file.pinned ? 'is-pinned' : ''} onClick={() => props.onPin(file)}>{file.pinned ? '★' : '☆'}</button>
                      <div class="recent-menu-wrap">
                        <button aria-label={`More options for ${file.name}`} aria-expanded={menu.value === file.id} onClick={() => { menu.value = menu.value === file.id ? null : file.id; }}>⋯</button>
                        {menu.value === file.id && (
                          <div class="recent-menu">
                            <button onClick={() => { menu.value = null; props.onOpen(file); }}>Open</button>
                            <button onClick={() => { menu.value = null; props.onRemove(file); }}>Remove from Recent</button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        </>}
      </div>
    </section>
  );
}
