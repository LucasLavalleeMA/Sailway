import type { ComponentChildren } from 'preact';
import { useSignal } from '@preact/signals';
import { useRef } from 'preact/hooks';

const ICONS: Record<string, string> = {
  new: 'M6 3h8l4 4v14H6z M14 3v4h4 M12 11v6 M9 14h6',
  open: 'M3 7h6l2 2h10v10H3z M3 11h18',
  save: 'M5 3h12l3 3v15H5z M8 3v6h8V3 M8 21v-7h8v7',
  saveas: 'M5 3h12l3 3v7 M5 3v18h7 M8 3v6h8V3 M16 17l4 4 M20 17l-4 4',
  undo: 'M9 7L4 12l5 5 M4 12h10a6 6 0 010 8h-3',
  redo: 'M15 7l5 5-5 5 M20 12H10a6 6 0 000 8h3',
  copy: 'M9 9h11v12H9z M5 15V3h11',
  cut: 'M6 3l12 14 M18 3L6 17 M5 18a2 2 0 104 0 2 2 0 10-4 0 M15 18a2 2 0 104 0 2 2 0 10-4 0',
  paste: 'M8 4h8v3H8z M6 5H4v16h16V5h-2 M9 12h6 M9 16h6',
  plus: 'M12 5v14 M5 12h14',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14 M10 11v6 M14 11v6',
  chart: 'M4 4v16h16 M7 15l4-5 3 3 5-7',
  sigma: 'M18 5H6l6 7-6 7h12',
  sheet: 'M3 4h18v16H3z M3 9h18 M3 14h18 M9 4v16 M15 4v16',
  nodes: 'M3 5h7v5H3z M14 14h7v5h-7z M10 7.5h2a2 2 0 012 2V14',
  text: 'M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 5l-4 14',
  zoomin: 'M11 4a7 7 0 100 14 7 7 0 000-14z M21 21l-5-5 M11 8v6 M8 11h6',
  zoomout: 'M11 4a7 7 0 100 14 7 7 0 000-14z M21 21l-5-5 M8 11h6',
  fit: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5 M9 9h6v6H9z',
  home: 'M3 11l9-8 9 8 M5 10v10h5v-6h4v6h5V10',
  help: 'M12 3a9 9 0 100 18 9 9 0 000-18z M9.5 9a2.5 2.5 0 115 0c0 2-2.5 2-2.5 4 M12 17v.5',
  csvin: 'M12 3v12 M7 10l5 5 5-5 M4 19h16',
  csvout: 'M12 15V3 M7 8l5-5 5 5 M4 19h16',
  hand: 'M8 13V5.5a1.5 1.5 0 013 0V12 M11 11V4a1.5 1.5 0 013 0v7 M14 11V5.5a1.5 1.5 0 013 0V13 M17 9.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-1.5a6 6 0 01-4.8-2.4L4.5 14.5a1.6 1.6 0 012.5-2L8 13.5',
  print: 'M7 8V3h10v5 M7 17H4v-7h16v7h-3 M7 14h10v7H7z',
  excel: 'M4 4h16v16H4z M9 8l6 8 M15 8l-6 8',
  link: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1 M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1',
  clear: 'M6 6l12 12 M18 6L6 18',
  fn: 'M9 4c-2 0-3 1-3 3v10c0 2-1 3-3 3 M6 11h6 M13 11l6 8 M19 11l-6 8',
  book: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2z M4 21V5 M9 7h6',
  layout: 'M4 4h6v6H4z M14 4h6v6h-6z M9 14h6v6H9z M7 10v2h10v-2 M12 12v2',
  group: 'M4 4h16v16H4z M4 10h16 M10 10v10',
  gear: 'M10.78 4.9 L10.81 2.07 L13.19 2.07 L13.22 4.9 L16.16 6.12 L18.18 4.14 L19.86 5.82 L17.88 7.84 L19.1 10.78 L21.93 10.81 L21.93 13.19 L19.1 13.22 L17.88 16.16 L19.86 18.18 L18.18 19.86 L16.16 17.88 L13.22 19.1 L13.19 21.93 L10.81 21.93 L10.78 19.1 L7.84 17.88 L5.82 19.86 L4.14 18.18 L6.12 16.16 L4.9 13.22 L2.07 13.19 L2.07 10.81 L4.9 10.78 L6.12 7.84 L4.14 5.82 L5.82 4.14 L7.84 6.12z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
  pin: 'M9 3h6l-1 6 3 3v2H7v-2l3-3z M12 14v7',
  popout: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  popin: 'M13 7v6H7 M4 4l9 9 M6 14v6h14V6h-6',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  reset: 'M4 12a8 8 0 102.5-5.8 M4 4v5h5',
  maximize: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5',
  restore: 'M9 4v5H4 M15 4v5h5 M9 20v-5H4 M15 20v-5h5',
  alignleft: 'M4 6h16 M4 10h10 M4 14h16 M4 18h10',
  aligncenter: 'M4 6h16 M7 10h10 M4 14h16 M7 18h10',
  alignright: 'M4 6h16 M10 10h10 M4 14h16 M10 18h10',
};

export function Icon({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <svg class="ribbon-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.plus} />
    </svg>
  );
}

export function RibbonButton({ icon, glyph, label, title, onClick, disabled, small, active, hint }: {
  icon?: string; glyph?: string; label: string; title?: string; onClick: () => void; disabled?: boolean; small?: boolean; active?: boolean; hint?: string;
}) {
  return (
    <button
      class={`rb ${small ? 'rb-small' : 'rb-large'} ${active ? 'rb-active' : ''}`}
      title={hint ? `${title ?? label} (${hint})` : (title ?? label)}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {glyph ? <b class={`rb-glyph glyph-${glyph}`}>{glyph.toUpperCase()}</b> : <Icon name={icon ?? 'plus'} size={small ? 16 : 24} />}
      <span>{label}</span>
    </button>
  );
}

export function RibbonGroup({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="rgroup" role="group" aria-label={label}>
      <div class="rgroup-body">{children}</div>
      <div class="rgroup-label">{label}</div>
    </div>
  );
}

export const RIBBON_TABS = ['File', 'Home', 'Insert', 'Sheet', 'Nodes', 'View', 'Help'] as const;
export type RibbonTab = (typeof RIBBON_TABS)[number];

export function RibbonTabs({ tab, onTab, collapsed, onToggle }: {
  tab: RibbonTab; onTab: (tab: RibbonTab) => void; collapsed: boolean; onToggle: () => void;
}) {
  return (
    <div class="ribbon-tabs" role="tablist">
      {RIBBON_TABS.map((name) => (
        <button
          key={name}
          role="tab"
          aria-selected={tab === name && !collapsed}
          class={`ribbon-tab ${name === 'File' ? 'ribbon-tab-file' : ''} ${tab === name && !collapsed ? 'ribbon-tab-active' : ''}`}
          onClick={() => { onTab(name); if (collapsed) onToggle(); }}
          onDblClick={onToggle}
        >{name}</button>
      ))}
      <button class="ribbon-collapse" title={collapsed ? 'Pin the ribbon' : 'Collapse the ribbon'} onClick={onToggle}>{collapsed ? '⌄' : '⌃'}</button>
    </div>
  );
}

/** Dropdown list, used by Insert > Function and Chart. Fixed-position so the ribbon's scroll area never clips it. */
export function FunctionMenu({ functions, onPick, disabled, label = 'Function', icon = 'sigma', title = 'Apply a function to the selected variable', small }: {
  functions: string[]; onPick: (name: string) => void; disabled?: boolean; label?: string; icon?: string; title?: string; small?: boolean;
}) {
  const open = useSignal<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLButtonElement | null>(null);
  return (
    <div class="rb-menu">
      <button ref={ref} class={`rb ${small ? 'rb-small' : 'rb-large'}`} disabled={disabled} title={title} onMouseDown={(event) => event.preventDefault()} onClick={() => {
        if (open.value) { open.value = null; return; }
        const rect = ref.current?.getBoundingClientRect();
        if (rect) open.value = { left: rect.left, top: rect.bottom + 2 };
      }}>
        <Icon name={icon} size={small ? 16 : 24} /><span>{label} ▾</span>
      </button>
      {open.value && <>
        <div class="rb-menu-shield" onClick={() => { open.value = null; }} />
        <div class="rb-menu-list" style={{ left: open.value.left, top: open.value.top }}>
          {functions.map((name) => <button key={name} onClick={() => { open.value = null; onPick(name); }}>{name}</button>)}
        </div>
      </>}
    </div>
  );
}

export function RibbonColor({ label, glyph, value, onChange, title }: { label: string; glyph: string; value: string; onChange: (color: string | null) => void; title: string }) {
  return (
    <label class="rb rb-small rb-color" title={title}>
      <b class={`rb-glyph glyph-${glyph}`} style={{ borderBottom: `3px solid ${value || 'transparent'}` }}>{glyph === 'fill' ? '▨' : 'A'}</b>
      <span>{label}</span>
      <input type="color" value={value || '#000000'} onInput={(event) => onChange(event.currentTarget.value)} />
      <button type="button" class="rb-color-clear" title="Clear" onClick={(event) => { event.preventDefault(); onChange(null); }}>×</button>
    </label>
  );
}

export function RibbonSelect({ label, value, options, onChange, width = 64 }: { label: string; value: string; options: string[]; onChange: (value: string) => void; width?: number }) {
  return (
    <label class="rb-select" title={label}>
      <select value={value} style={{ width }} onChange={(event) => onChange(event.currentTarget.value)}>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}
