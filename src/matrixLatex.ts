/**
 * The equation box produces ASCII math where a matrix becomes ((1,2),(3,4)), which Math.js reads as
 * nonsense. This converts the box's LaTeX into Sailway notation instead:
 *   column  [1, 2, 3]      row  [[1, 2, 3]]      matrix  [[1, 2], [3, 4]]
 */
type Converter = (latex: string) => string;

const ENVIRONMENT = /\\begin\{([pbBvV]?matrix)\}([\s\S]*?)\\end\{\1\}/g;

/** Splits a LaTeX matrix body into rows and cells. */
function cells(body: string): string[][] {
  return body.split(/\\\\/).map((row) => row.trim()).filter((row) => row.length > 0).map((row) => row.split('&').map((cell) => cell.trim()));
}

export function matrixText(rows: string[][]): string {
  const width = Math.max(...rows.map((row) => row.length));
  const full = rows.map((row) => Array.from({ length: width }, (_, i) => row[i] === undefined || row[i] === '' ? '0' : row[i]));
  if (width === 1) return `[${full.map((row) => row[0]).join(', ')}]`;
  if (full.length === 1) return `[[${full[0].join(', ')}]]`;
  return `[${full.map((row) => `[${row.join(', ')}]`).join(', ')}]`;
}

/** Converts LaTeX from the equation box to a Sailway expression. `toAscii` converts matrix-free LaTeX. */
export function latexToExpression(latex: string, toAscii: Converter): string {
  const matrices: string[] = [];
  const stripped = latex.replace(ENVIRONMENT, (_all, kind: string, body: string) => {
    const converted = matrixText(cells(body).map((row) => row.map((cell) => toAscii(cell).trim())));
    matrices.push(kind === 'vmatrix' ? `det(${converted})` : converted);
    return ` \\xi_{${matrices.length - 1}} `;
  });
  if (!matrices.length) return toAscii(latex).trim();
  let out = toAscii(stripped).trim();
  const slot = /xi_(?:\((\d+)\)|(\d+))/g;
  out = out.replace(/\b(det|inv)\s*(xi_(?:\(\d+\)|\d+))/g, '$1($2)');
  out = out.replace(slot, (all, grouped: string | undefined, plain: string | undefined, offset: number, whole: string) => {
    const text = matrices[Number(grouped ?? plain)];
    if (text === undefined) return all;
    // Implicit multiplication (2M, M2, M(x)) is not understood next to a matrix literal.
    const before = whole.slice(0, offset).trimEnd().slice(-1);
    const after = whole.slice(offset + all.length).trimStart().charAt(0);
    return `${/[\w)\]]/.test(before) ? ' * ' : ''}${text}${/[\w(]/.test(after) ? ' * ' : ''}`;
  });
  return out.replace(/\s+/g, ' ').trim();
}
