import { useEffect, useMemo, useState } from 'preact/hooks';
import { dataRowCount, describeColumns, detectDelimiter, guessOptions, parseDelimited, previewRows, unreadable, type ImportColumn, type ImportOptions } from '../core/importData';
import { readRows } from '../dataFiles';

const WORKBOOK = /\.(xlsx|xlsm)$/i;
type Loaded = { rows: string[][]; options: ImportOptions; columns: ImportColumn[] };

const load = (rows: string[][], options: ImportOptions): Loaded => ({ rows, options, columns: describeColumns(rows, options) });

/** Shows the start of a data file and asks what to bring in before anything is written to the text. */
export function ImportDialog({ file, onImport, onClose }: {
  file: File;
  onImport: (rows: string[][], options: ImportOptions, columns: ImportColumn[]) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [delimiter, setDelimiter] = useState(',');
  const [state, setState] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState('');
  const workbook = WORKBOOK.test(file.name);

  const fromText = (content: string, separator: string) => {
    const rows = parseDelimited(content, separator);
    setState(load(rows, guessOptions(rows, separator)));
  };
  useEffect(() => {
    let active = true;
    setState(null); setProblem('');
    void (async () => {
      try {
        if (workbook) {
          const { rows } = await readRows(file.name, new Uint8Array(await file.arrayBuffer()));
          if (active) setState(load(rows, guessOptions(rows, ',')));
        } else {
          const content = await file.text();
          const separator = detectDelimiter(content);
          if (!active) return;
          setText(content); setDelimiter(separator);
          fromText(content, separator);
        }
      } catch (error) { if (active) setProblem(error instanceof Error ? error.message : String(error)); }
    })();
    return () => { active = false; };
  }, [file]);

  const rowCount = state ? dataRowCount(state.rows, state.options) : 0;
  const preview = state ? previewRows(state.rows, state.options) : [];
  const chosen = state?.columns.filter((column) => column.include).length ?? 0;
  const bad = useMemo(() => (state ? unreadable(state.rows, state.options, state.columns) : 0), [state]);
  const option = (patch: Partial<ImportOptions>) => { if (state) setState(load(state.rows, { ...state.options, ...patch })); };
  const column = (index: number, patch: Partial<ImportColumn>) => { if (state) setState({ ...state, columns: state.columns.map((item) => (item.index === index ? { ...item, ...patch } : item)) }); };
  const includeAll = (include: boolean) => { if (state) setState({ ...state, columns: state.columns.map((item) => ({ ...item, include })) }); };

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <form class="help-modal import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title" onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }}
        onSubmit={(event) => { event.preventDefault(); if (state && chosen) onImport(state.rows, state.options, state.columns); }}>
        <header><strong id="import-title">Import {file.name}</strong><button type="button" aria-label="Close" onClick={onClose}>×</button></header>
        {problem && <div class="import-note" role="alert">{problem}</div>}
        {!state && !problem && <div class="import-note">Reading the file…</div>}
        {state && <>
          <div class="import-options">
            {!workbook && <label>Separator<select value={delimiter} onChange={(event) => { setDelimiter(event.currentTarget.value); if (text !== null) fromText(text, event.currentTarget.value); }}>
              <option value=",">Comma</option><option value=";">Semicolon</option><option value={'\t'}>Tab</option>
            </select></label>}
            <label>Skip rows<input type="number" min={0} value={state.options.skip} onChange={(event) => option({ skip: Math.max(0, Math.floor(Number(event.currentTarget.value)) || 0) })} /></label>
            <label class="import-check"><input type="checkbox" checked={state.options.header} onChange={(event) => option({ header: event.currentTarget.checked })} />First row is names</label>
            <label class="import-check"><input type="checkbox" checked={state.options.unitsRow} disabled={!state.options.header} onChange={(event) => option({ unitsRow: event.currentTarget.checked })} />Second row is units</label>
            <label class="import-check"><input type="checkbox" checked={state.options.decimalComma} onChange={(event) => option({ decimalComma: event.currentTarget.checked })} />Comma is the decimal point</label>
            <span class="import-all"><button type="button" onClick={() => includeAll(true)}>All columns</button><button type="button" onClick={() => includeAll(false)}>None</button></span>
          </div>
          <div class="import-preview">
            <table>
              <thead><tr>{state.columns.map((item) => (
                <th key={item.index} class={item.include ? '' : 'import-off'}>
                  <label class="import-check"><input type="checkbox" checked={item.include} onChange={(event) => column(item.index, { include: event.currentTarget.checked })} />Import</label>
                  <input aria-label="Name" placeholder="Name" value={item.name} onInput={(event) => column(item.index, { name: event.currentTarget.value })} />
                  <input aria-label="Unit" placeholder="Unit" value={item.unit} onInput={(event) => column(item.index, { unit: event.currentTarget.value })} />
                  <select aria-label="Type" value={item.type} onChange={(event) => column(item.index, { type: event.currentTarget.value as ImportColumn['type'] })}><option value="number">Numbers</option><option value="text">Text</option></select>
                </th>
              ))}</tr></thead>
              <tbody>{preview.map((row, r) => <tr key={r}>{state.columns.map((item) => <td key={item.index} class={item.include ? '' : 'import-off'}>{row[item.index] ?? ''}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <div class="import-note">
            {rowCount.toLocaleString()} row{rowCount === 1 ? '' : 's'}{rowCount > preview.length ? ` (first ${preview.length} shown)` : ''}, {chosen} of {state.columns.length} columns.
            {bad > 0 && ` ${bad.toLocaleString()} cell${bad === 1 ? ' is' : 's are'} not a number and will be left blank.`}
            {rowCount * chosen > 500_000 && ' This is a large import and may make the text editor slow.'}
          </div>
        </>}
        <div class="dialog-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" class="primary" disabled={!state || !chosen || !rowCount}>Import</button>
        </div>
      </form>
    </div>
  );
}
