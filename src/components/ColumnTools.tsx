import { useState } from 'preact/hooks';
import { FILTER_TESTS, type FilterTest, type SelectionStats } from '../core/columnTools';
import type { SheetColumn } from '../core/sheet';

/** Adds a column computed from other columns, one value per row. */
export function FormulaForm({ columns, onAdd, onClose }: {
  columns: SheetColumn[];
  onAdd: (name: string, formula: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [formula, setFormula] = useState('');
  const variables = columns.filter((column) => column.sub === 0);
  return (
    <form class="sheet-tool-form" aria-label="Formula column" onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }} onSubmit={(event) => { event.preventDefault(); onAdd(name.trim(), formula.trim().replace(/^=/, '').trim()); }}>
      <label>New column<input value={name} placeholder="Speed (m/s)" autoFocus onInput={(event) => setName(event.currentTarget.value)} /></label>
      <label class="sheet-tool-wide">= <input value={formula} placeholder="d / t" aria-label="Formula" spellcheck={false} onInput={(event) => setFormula(event.currentTarget.value)} /></label>
      <button type="submit" disabled={!formula.trim()}>Add column</button>
      <button type="button" aria-label="Close" onClick={onClose}>×</button>
      <div class="sheet-tool-hint">Each row is worked out on its own. Click to use a column:
        {variables.map((column) => <button type="button" key={column.key} onClick={() => setFormula((text) => `${text}${text && !/[\s(]$/.test(text) ? ' ' : ''}${column.name}`)}>{column.name}{column.label === column.name ? '' : ` (${column.label})`}</button>)}
      </div>
    </form>
  );
}

/** Copies the rows that pass a test into new columns. */
export function FilterForm({ columns, initial, onFilter, onClose }: {
  columns: SheetColumn[];
  initial?: string;
  onFilter: (column: SheetColumn, test: FilterTest, value: string) => void;
  onClose: () => void;
}) {
  const variables = columns.filter((column) => column.sub === 0 && column.span === 1 && column.rowCount > 1);
  const [key, setKey] = useState(variables.find((column) => column.nodeId === initial)?.nodeId ?? variables[0]?.nodeId ?? '');
  const [test, setTest] = useState<FilterTest>('>');
  const [value, setValue] = useState('');
  const column = variables.find((item) => item.nodeId === key);
  const text = !!column?.values.some((item) => typeof item === 'string' && item !== '');
  const tests = text ? FILTER_TESTS.slice(0, 2) : FILTER_TESTS;
  const chosen = tests.includes(test) ? test : '=';
  return (
    <form class="sheet-tool-form" aria-label="Filter rows" onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }} onSubmit={(event) => { event.preventDefault(); if (column) onFilter(column, chosen, value.trim()); }}>
      <label>Keep rows where<select value={key} onChange={(event) => setKey(event.currentTarget.value)}>{variables.map((item) => <option key={item.nodeId} value={item.nodeId}>{item.label}</option>)}</select></label>
      <select aria-label="Comparison" value={chosen} onChange={(event) => setTest(event.currentTarget.value as FilterTest)}>{tests.map((item) => <option key={item} value={item}>{item}</option>)}</select>
      <input aria-label="Value" value={value} autoFocus placeholder={text ? 'text' : 'number'} onInput={(event) => setValue(event.currentTarget.value)} />
      <button type="submit" disabled={!column || !value.trim()}>Filter</button>
      <button type="button" aria-label="Close" onClick={onClose}>×</button>
      <div class="sheet-tool-hint">{variables.length ? 'The matching rows are copied into new columns. The original stays as it is.' : 'Filtering needs a column with at least two rows.'}</div>
    </form>
  );
}

export function StatsReadout({ stats }: { stats: SelectionStats }) {
  return <div class="sheet-stats" aria-label="Selection statistics">
    <span>Count {stats.count}</span><span>Average {stats.average}</span><span>Sum {stats.sum}</span><span>Min {stats.min}</span><span>Max {stats.max}</span>
  </div>;
}
