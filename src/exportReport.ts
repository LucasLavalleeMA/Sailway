import type { CellFormat, Workspace } from './core/model';
import { exportGrid, type ExportCell } from './core/exportGrid';
import { cellKey } from './core/cellFormat';
import { plotImage } from './exportPlots';

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char] as string));
const DEFAULT_COLUMN_PX = 96;

function cellCss(cell: ExportCell): string {
  const format = cell.format ?? {};
  const deco: CellFormat = cell.deco ?? {};
  const name = cell.kind === 'name';
  const css: string[] = [];
  const bold = deco.bold ?? (format.FontWeight === 'bold' || name);
  if (bold) css.push('font-weight:700');
  if (deco.italic ?? format.FontAngle === 'italic') css.push('font-style:italic');
  if (deco.underline ?? format.FontUnderline) css.push('text-decoration:underline');
  const color = deco.textColor ?? format.Color;
  if (color) css.push(`color:${color}`);
  const fill = deco.fillColor ?? format.BackgroundColor ?? (name ? '#e7e6e6' : undefined);
  if (fill) css.push(`background:${fill}`);
  const size = deco.fontSize ?? format.FontSize;
  if (size) css.push(`font-size:${size}px`);
  css.push(`text-align:${deco.alignment ?? (name ? format.HeaderAlignment : format.HorizontalAlignment) ?? (typeof cell.value === 'number' ? 'right' : 'left')}`);
  if (deco.borders) {
    const line = `1px ${deco.borderStyle ?? 'solid'} ${deco.borderColor ?? '#202020'}`;
    css.push(`border-top:${deco.borders.top ? line : 'none'}`, `border-right:${deco.borders.right ? line : 'none'}`, `border-bottom:${deco.borders.bottom ? line : 'none'}`, `border-left:${deco.borders.left ? line : 'none'}`);
  }
  return css.join(';');
}

/** A self-contained printable page: the sheet as it looks, the graphs and the workspace text. */
export async function reportHtml(workspace: Workspace, script: string, title: string): Promise<string> {
  const grid = exportGrid(workspace);
  const widths = workspace.columnWidths ?? {};
  const covered = new Set<string>();
  const body: string[] = [];
  for (let r = 0; r < grid.rows; r++) {
    const cells: string[] = [];
    for (let c = 0; c < grid.cols; c++) {
      const key = cellKey(c, r);
      if (covered.has(key)) continue;
      const cell = grid.cells.get(key);
      if (!cell) { cells.push('<td></td>'); continue; }
      const span = cell.span && cell.span > 1 ? cell.span : 1;
      for (let i = 1; i < span; i++) covered.add(cellKey(c + i, r));
      cells.push(`<td${span > 1 ? ` colspan="${span}"` : ''} style="${cellCss(cell)}">${escapeHtml(cell.text)}</td>`);
    }
    body.push(`<tr>${cells.join('')}</tr>`);
  }
  const columns = Array.from({ length: grid.cols }, (_, c) => `<col style="width:${widths[String(c)] ?? DEFAULT_COLUMN_PX}px">`).join('');
  const figures: string[] = [];
  for (const plot of workspace.plots ?? []) {
    const width = Math.min(760, Math.max(360, plot.size.width || 600)), height = Math.round(width * ((plot.size.height || 400) / (plot.size.width || 600)));
    const image = await plotImage(plot, workspace, width, height);
    figures.push(image ? `<figure><img src="${image}" width="${width}" height="${height}" alt="${escapeHtml(plot.title)}"><figcaption>${escapeHtml(plot.title)}</figcaption></figure>` : `<p class="note">${escapeHtml(plot.title)} could not be drawn.</p>`);
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page { size: landscape; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 0; font: 12px 'Segoe UI', Arial, sans-serif; color: #202020; }
h1 { font-size: 20px; margin: 0 0 2px; }
h2 { font-size: 13px; margin: 20px 0 6px; padding-bottom: 3px; border-bottom: 1px solid #c8c6c4; text-transform: uppercase; letter-spacing: .06em; color: #444; }
.meta { color: #666; margin-bottom: 4px; }
table { border-collapse: collapse; table-layout: fixed; }
td { border: 1px solid #e1dfdd; padding: 2px 6px; height: 20px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
figure { margin: 8px 24px 8px 0; display: inline-block; vertical-align: top; break-inside: avoid; }
figure img { display: block; border: 1px solid #c8c6c4; }
figcaption { text-align: center; color: #555; margin-top: 3px; }
pre { margin: 0; font: 11px Consolas, 'Courier New', monospace; white-space: pre-wrap; }
.note { color: #a02222; }
table, tr, td { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body>
<h1>${escapeHtml(title)}</h1><div class="meta">Sailway · ${escapeHtml(new Date().toLocaleString())}</div>
${grid.cols ? `<h2>Sheet</h2><table><colgroup>${columns}</colgroup><tbody>${body.join('')}</tbody></table>` : ''}
${figures.length ? `<h2>Graphs</h2>${figures.join('')}` : ''}
<h2>Workspace text</h2><pre>${escapeHtml(script.replace(/\r\n/g, '\n'))}</pre>
</body></html>`;
}

/** Opens the print dialog for the report (choose "Save as PDF" there to make a PDF). */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    frame.srcdoc = html;
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) { frame.remove(); resolve(); return; }
      win.addEventListener('afterprint', () => { frame.remove(); resolve(); });
      window.setTimeout(() => { win.focus(); win.print(); }, 150);
      // Some webviews never fire afterprint; clean up eventually.
      window.setTimeout(() => { frame.remove(); resolve(); }, 10 * 60 * 1000);
    };
    document.body.appendChild(frame);
  });
}
