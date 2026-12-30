import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'sailway-test-'));
const bundle = async (entry, name) => {
  const outfile = join(dir, `${name}.mjs`);
  await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' });
  return import(pathToFileURL(outfile).href);
};
const core = await bundle('src/core/index.ts', 'core');
const sheet = await bundle('src/core/sheet.ts', 'sheet');
const cellFmt = await bundle('src/core/cellFormat.ts', 'cellFormat');
const { WorkspaceStore } = core;

const store = (text) => {
  const s = new WorkspaceStore({ nodes: [], wires: [], groups: [] });
  s.replaceFromText(text);
  return s;
};

test('sheetColumns lists variables in source order and spans matrices', () => {
  const s = store('x = [1, 2, 3]\nm = [[1, 2], [3, 4]]\ny = x * 2\nf(t) = t^2\n');
  const cols = sheet.sheetColumns(s.workspace.value);
  assert.deepEqual(cols.map((c) => c.name), ['x', 'm', 'm', 'y']);
  assert.equal(cols[0].literal, true);
  assert.equal(cols[3].literal, false);
  assert.deepEqual(cols[3].values, [2, 4, 6]);
});

test('writeBlock edits and extends literal columns, refusing computed ones', () => {
  const s = store('x = [1, 2, 3]\ny = x * 2\n');
  const cols = sheet.sheetColumns(s.workspace.value);
  assert.equal([...sheet.writeBlock(cols, 0, 1, [['9']]).values()][0], '[1,9,3]');
  assert.equal([...sheet.writeBlock(cols, 0, 4, [['7']]).values()][0], '[1,2,3,"",7]');
  assert.throws(() => sheet.writeBlock(cols, 1, 0, [['1']]), /computed/);
});

test('editing a cell through the store keeps the text as source of truth', () => {
  const s = store('x = [1, 2, 3]\ny = x * 2\n');
  const cols = sheet.sheetColumns(s.workspace.value);
  const [nodeId, formula] = [...sheet.writeBlock(cols, 0, 0, [['10']])][0];
  s.setCellFormula(nodeId, 'result', formula);
  assert.match(s.text.value, /x = \[10,2,3\]/);
  assert.deepEqual(sheet.sheetColumns(s.workspace.value)[1].values, [20, 4, 6]);
  s.undo();
  assert.match(s.text.value, /x = \[1, 2, 3\]/);
});

test('clearBlock truncates a column tail', () => {
  const s = store('x = [1, 2, 3, 4]\n');
  const cols = sheet.sheetColumns(s.workspace.value);
  assert.equal([...sheet.clearBlock(cols, 0, 0, 2, 3).values()][0], '[1,2]');
});

test('csv round trip', () => {
  const rows = sheet.parseCsv('Time (s),Value\n1,a\n2,"b,c"\n');
  assert.deepEqual(rows, [['Time (s)', 'Value'], ['1', 'a'], ['2', 'b,c']]);
  const lines = sheet.csvToDefinitions(rows, new Set());
  assert.deepEqual(lines, ['Time_s = [1,2]', 'Value = ["a","b,c"]']);
  const s = store(lines.join('\n') + '\n');
  assert.equal(sheet.toCsv(sheet.sheetColumns(s.workspace.value)), 'Time_s,Value\n1,a\n2,"b,c"\n');
});

test('clipboard parsing and column letters', () => {
  assert.deepEqual(sheet.parseClipboard('1\t2\r\n3\t4\r\n'), [['1', '2'], ['3', '4']]);
  assert.equal(sheet.columnLetter(27), 'AB');
  assert.equal(sheet.columnIndexFromLetters('AB'), 27);
});

test('renaming a variable rewrites every reference', () => {
  const s = store('x = [1, 2, 3]\ny = x * 2\nx.name = "Input"\nG = Graph(y, x=x)\nNode(x, y)\n');
  s.setVariableName('calc-x', 'time');
  assert.equal(s.parseError.value, null);
  assert.match(s.text.value, /time = \[1, 2, 3\]/);
  assert.match(s.text.value, /y = time \* 2/);
  assert.match(s.text.value, /time\.name = "Input"/);
  assert.match(s.text.value, /x=time/);
  assert.match(s.text.value, /Node\(time, y\)/);
  assert.throws(() => s.setVariableName('calc-time', 'y'), /already defined/);
});

test('expression boxes: leading = is ignored, name = expr renames', () => {
  const s = store('x = [1, 2, 3]\ny = x * 2\n');
  s.setCellFormula('calc-y', 'result', '=x*3');
  assert.match(s.text.value, /y = x\*3/);
  s.setCellFormula('calc-y', 'result', 'z = x*4');
  assert.match(s.text.value, /z = x\*4/);
  assert.doesNotMatch(s.text.value, /\by = /);
});

test('formatting is stored as MATLAB-style property lines and survives round trips', () => {
  const s = store('x = [1, 2, 3]\n');
  s.setVariableFormat(['calc-x'], { FontWeight: 'bold', Color: '#c00000', HorizontalAlignment: 'center' });
  assert.match(s.text.value, /x\.FontWeight = "bold"/);
  assert.match(s.text.value, /x\.Color = "#c00000"/);
  const fmt = s.workspace.value.nodes.find((n) => n.id === 'calc-x').format;
  assert.deepEqual(fmt, { FontWeight: 'bold', Color: '#c00000', HorizontalAlignment: 'center' });
  s.setVariableFormat(['calc-x'], { FontWeight: 'normal' });
  assert.doesNotMatch(s.text.value, /FontWeight/);
  s.setVariableFormat(['calc-x'], { Collapsed: true });
  s.removeNodes(['calc-x']);
  assert.equal(s.parseError.value, null);
  assert.doesNotMatch(s.text.value, /Collapsed/);
});

test('resizeLiteral adds rows and columns', () => {
  assert.equal(sheet.resizeLiteral([1, 2], 3, 1), '[1,2,3]');
  assert.equal(sheet.resizeLiteral([7, 2], 2, 2), '[[7,""],[2,""]]');
  assert.equal(sheet.resizeLiteral(5, 1, 1), '5');
});

const calc = await bundle('src/core/calculator.ts', 'calc');

test('sortCalculatorDefinitions orders by dependency and keeps attached lines', () => {
  const out = calc.sortCalculatorDefinitions('y = x*2\ny.Color = "#c00000"\nz = y+1\nx = [1,2]\nNode(z, pos=(0, 0))\n');
  assert.equal(out, 'x = [1,2]\ny = x*2\ny.Color = "#c00000"\nz = y+1\nNode(z, pos=(0, 0))\n');
  assert.equal(calc.sortCalculatorDefinitions('x = 1\ny = x\n'), 'x = 1\ny = x\n');
});

test('editing a formula to use a later variable reorders the text', () => {
  const s = store('a = [1,2]\nb = [3,4]\n');
  s.setCellFormula('calc-a', 'result', 'b*2');
  assert.equal(s.text.value.split('\n')[0], 'b = [3,4]');
  assert.equal(s.parseError.value, null);
  assert.deepEqual(s.workspace.value.nodes.find((n) => n.id === 'calc-a').outputs[0].value.toArray(), [6, 8]);
});

test('a node with dependents can be deleted and the dependents just error', () => {
  const s = store('x = [1,2]\ny = x*2\n');
  s.removeNodes(['calc-x']);
  assert.ok(!s.text.value.includes('x = '));
  assert.ok(s.workspace.value.nodes.some((n) => n.id === 'calc-y'));
});

test('deleting a variable also drops graphs and Node lines that used it', () => {
  const s = store('x = [1,2]\ny = x*2\nG = Graph(x, pos=(0, 0), size=(300, 200))\nNode(x, pos=(0, 0))\n');
  s.removeNodes(['calc-x']);
  assert.equal(s.parseError.value, null);
  assert.ok(!/Graph|Node\(x/.test(s.text.value));
  assert.ok(s.workspace.value.nodes.some((n) => n.id === 'calc-y'));
});

test('AngleMode switches trigonometry to degrees from that line on', () => {
  const s = store('AngleMode("degrees")\nx = sin(30)\ny = asin(0.5)\nAngleMode("radians")\nz = sin(0)\nw = cos(pi)\n');
  assert.equal(s.parseError.value, null);
  const value = (name) => s.workspace.value.nodes.find((n) => n.id === `calc-${name}`).outputs[0].value;
  assert.ok(Math.abs(value('x') - 0.5) < 1e-9);
  assert.ok(Math.abs(value('y') - 30) < 1e-9);
  assert.ok(Math.abs(value('w') + 1) < 1e-9);
});

test('readAngleMode / writeAngleMode edit the top-of-file line', () => {
  assert.equal(calc.readAngleMode('x = 1\n'), 'radians');
  const t = calc.writeAngleMode('x = sin(30)\n', 'degrees');
  assert.equal(t, 'AngleMode("degrees")\nx = sin(30)\n');
  assert.equal(calc.readAngleMode(t), 'degrees');
  assert.equal(calc.writeAngleMode(t, 'radians'), 'AngleMode("radians")\nx = sin(30)\n');
  assert.equal(calc.writeAngleMode('x = 1\n', 'radians'), 'x = 1\n');
  const s = store(t);
  assert.ok(Math.abs(s.workspace.value.nodes[0].outputs[0].value - 0.5) < 1e-9);
});

test('sheet layout honours x.Column / x.Row and avoids overlaps', () => {
  const s = store('a = [1,2,3]\nb = [4,5]\nc = [6]\nb.Column = 5\nb.Row = 3\nc.Column = 5\nc.Row = 3\n');
  assert.equal(s.parseError.value, null);
  const cols = sheet.sheetColumns(s.workspace.value);
  const at = (n) => { const c = cols.find((x) => x.name === n); return [c.gridCol, c.gridRow]; };
  assert.deepEqual(at('a'), [0, 0]);
  assert.deepEqual(at('b'), [4, 2]);
  assert.deepEqual(at('c'), [1, 2]);
});

test('spreadsheet functions work in formulas', () => {
  const s = store('v = [10, 20, 30, 40, 50]\nm = AVERAGE(v)\nsd = STDEV(v)\nt = TRIM(v, 2, 4)\nr = ROUND(3.14159, 2)\ntotal = SUM(v, 5)\n');
  assert.equal(s.parseError.value, null);
  const value = (n) => s.workspace.value.nodes.find((x) => x.id === `calc-${n}`).outputs[0].value;
  assert.equal(value('m'), 30);
  assert.ok(Math.abs(value('sd') - 15.8113883) < 1e-6);
  assert.deepEqual(value('t').toArray ? value('t').toArray() : value('t'), [20, 30, 40]);
  assert.equal(value('r'), 3.14);
  assert.equal(value('total'), 155);
});

test('number format, unit and header alignment properties', () => {
  const s = store('v = [0.5, 0.25]\nv.NumberFormat = "percent"\nv.Decimals = 0\nv.Unit = "m/s"\nv.AlignDecimal = true\nv.HeaderAlignment = "center"\n');
  assert.equal(s.parseError.value, null);
  const f = s.workspace.value.nodes.find((n) => n.id === 'calc-v').format;
  assert.equal(f.NumberFormat, 'percent');
  assert.equal(f.Unit, 'm/s');
  assert.equal(sheet.formatNumber(0.5, f), '50%');
  assert.equal(sheet.formatNumber(3.14159, { NumberFormat: 'number', Decimals: 2 }), '3.14');
  assert.equal(sheet.formatNumber(12345, { NumberFormat: 'scientific', Decimals: 1 }), '1.2e+4');
  s.setVariableFormat(['calc-v'], { NumberFormat: 'general', Unit: null, HeaderAlignment: 'left' });
  assert.ok(!s.text.value.includes('NumberFormat'));
});

test('cell formats round-trip through Format lines', () => {
  const s = store('a = [1,2,3]\nb = [4,5,6]\n');
  s.updateDecoration((formats, widths) => {
    cellFmt.formatSelection(formats, [{ x: 0, y: 0, width: 2, height: 2 }], { bold: true, fillColor: '#ffff00' });
    cellFmt.formatSelection(formats, [{ x: 0, y: 3, width: 1, height: 1 }], { textColor: '#c00000' }, 'outer');
    widths['2'] = 140;
  });
  assert.equal(s.parseError.value, null);
  assert.match(s.text.value, /Format\("A1:B2", FontWeight="bold", BackgroundColor="#ffff00"\)/);
  assert.match(s.text.value, /ColumnWidth\(3, 140\)/);
  const w = s.workspace.value;
  assert.equal(w.cellFormats['1,1'].bold, true);
  assert.equal(w.cellFormats['0,3'].borders.top, true);
  assert.equal(w.columnWidths['2'], 140);
  s.updateDecoration((formats) => { cellFmt.formatSelection(formats, [{ x: 0, y: 0, width: 5, height: 5 }], {}, undefined, true); });
  assert.ok(!s.text.value.includes('Format('));
  assert.equal(Object.keys(s.workspace.value.cellFormats ?? {}).length, 0);
});

test('resizeLiteral continues arithmetic sequences', () => {
  assert.equal(sheet.resizeLiteral([1, 2, 3], 5, 1), '[1,2,3,4,5]');
  assert.equal(sheet.resizeLiteral([1, 4, 9], 4, 1), '[1,4,9,""]');
  assert.equal(sheet.resizeLiteral(5, 3, 1), '[5,"",""]');
});

const templates = await bundle('src/core/templates.ts', 'templates');
test('bundled templates evaluate without errors', () => {
  for (const template of templates.TEMPLATES) {
    const s = store(template.text);
    assert.equal(s.parseError.value, null, template.title);
    const failures = s.lineOutputs.value.filter((line) => line.error);
    assert.deepEqual(failures, [], template.title);
  }
  const ke = store(templates.TEMPLATES[0].text).workspace.value.nodes.find((n) => n.id === 'calc-KE').outputs[0].value;
  assert.deepEqual((ke.toArray ? ke.toArray() : ke).map(Number), [150, 600, 1350, 2400, 3750]);
});

test('scalar functions apply element by element, in radians and degrees', () => {
  const s = store('a = [0, 90, 180]\nr = sin(a*pi/180)\nAngleMode("degrees")\nd = cos(a)\nq = sqrt([4, 9])\ni = asin([0, 1])\n');
  assert.equal(s.parseError.value, null);
  const arr = (n) => { const v = s.workspace.value.nodes.find((x) => x.id === `calc-${n}`).outputs[0].value; return (v.toArray ? v.toArray() : v).map(Number); };
  assert.ok(Math.abs(arr('r')[1] - 1) < 1e-12);
  assert.ok(Math.abs(arr('d')[1]) < 1e-12 && Math.abs(arr('d')[2] + 1) < 1e-12);
  assert.deepEqual(arr('q'), [2, 3]);
  assert.ok(Math.abs(arr('i')[1] - 90) < 1e-9);
});

test('Graph cell and span options place a graph on sheet cells and round-trip', () => {
  const s = store('x = [1, 2, 3]\ny = x * 2\nG = Graph(y, x=x, cell=(3, 4), span=(6, 12))\n');
  const plot = s.workspace.value.plots[0];
  assert.deepEqual(plot.sheet, { col: 3, row: 4, cols: 6, rows: 12 });
  s.updatePlot(plot.id, { sheet: { col: 5, row: 1, cols: 8, rows: 10 } });
  assert.match(s.text.value, /cell=\(5, 1\), span=\(8, 10\)/);
  assert.deepEqual(s.workspace.value.plots[0].sheet, { col: 5, row: 1, cols: 8, rows: 10 });
  assert.throws(() => store('x = [1]\nG = Graph(x, cell=(1.5, 0))\n').workspace.value.plots[0]);
});

test('latexToExpression turns equation-box matrices into Sailway notation', async () => {
  const { latexToExpression } = await bundle('src/matrixLatex.ts', 'matrixLatex');
  const toAscii = (latex) => latex.replace(/\\xi_\{(\d+)\}/g, 'xi_$1').replace(/\\det/g, 'det').replace(/\\cdot/g, '*').replace(/\s*=\s*/g, '=');
  assert.equal(latexToExpression('M=\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}', toAscii), 'M=[[1, 2], [3, 4]]');
  assert.equal(latexToExpression('c=\\begin{bmatrix}1\\\\2\\\\3\\end{bmatrix}', toAscii), 'c=[1, 2, 3]');
  assert.equal(latexToExpression('r=\\begin{pmatrix}1&2&3\\end{pmatrix}', toAscii), 'r=[[1, 2, 3]]');
  assert.equal(latexToExpression('d=\\det\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}', toAscii), 'd=det([[1, 2], [3, 4]])');
  assert.equal(latexToExpression('P=2\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}', toAscii), 'P=2 * [[1, 0], [0, 1]]');
});

const outputOf = (s, name) => {
  const node = s.workspace.value.nodes.find((n) => n.outputs.some((o) => o.name === name));
  return node.outputs.find((o) => o.name === name).value;
};
const toArr = (v) => (v && typeof v.toArray === 'function' ? v.toArray() : v);
const close = (actual, expected, tol = 1e-6) => assert.ok(Math.abs(actual - expected) < tol, `${actual} is not within ${tol} of ${expected}`);

test('solvers: fzero, solve, fsolve and minimisation', () => {
  const s = store('f(x) = x^2 - 2\nr = fzero(f, 1)\nr2 = fzero(f, [0, 3])\nr3 = solve("x^3 = 27", 2)\nA = [[2, 1], [1, 3]]\nb = [3, 5]\nv = solve(A, b)\nF(x) = [x[1]^2 + x[2]^2 - 1, x[1] - x[2]]\nq = fsolve(F, [1, 0.5])\nm = fminbnd("(x-2)^2 + 1", 0, 5)\nn = fminsearch("(x[1]-1)^2 + (x[2]+2)^2", [0, 0])\n');
  assert.equal(s.parseError.value, null);
  close(outputOf(s, 'r'), Math.SQRT2, 1e-9);
  close(outputOf(s, 'r2'), Math.SQRT2, 1e-9);
  close(outputOf(s, 'r3'), 3, 1e-9);
  const v = toArr(outputOf(s, 'v')); close(v[0], 0.8); close(v[1], 1.4);
  const q = toArr(outputOf(s, 'q')); close(q[0], Math.SQRT1_2, 1e-6); close(q[1], Math.SQRT1_2, 1e-6);
  close(outputOf(s, 'm'), 2, 1e-6);
  const n = toArr(outputOf(s, 'n')); close(n[0], 1, 1e-4); close(n[1], -2, 1e-4);
});

test('solvers: polynomials, fitting, interpolation and integration', () => {
  const s = store('x = [0, 1, 2, 3, 4]\ny = [1, 3, 7, 13, 21]\np = polyfit(x, y, 2)\nyy = polyval(p, 5)\nrt = roots([1, -3, 2])\nci = roots([1, 0, 1])\nit = interp1(x, y, 2.5)\nt = trapz(x, y)\nI = integral("x^2", 0, 3)\nI2 = integral("exp(-x^2)", -Infinity, Infinity)\nd = polyder([1, 2, 3])\nfit = lsqcurvefit("p[1] * exp(p[2] * x)", [1, 0.1], [0, 1, 2, 3], [2, 5.436563656918090, 14.778112197861300, 40.171073846375336])\n');
  assert.equal(s.parseError.value, null);
  const p = toArr(outputOf(s, 'p')); close(p[0], 1, 1e-9); close(p[1], 1, 1e-9); close(p[2], 1, 1e-9);
  close(outputOf(s, 'yy'), 31, 1e-8);
  const rt = toArr(outputOf(s, 'rt')); close(rt[0], 1, 1e-9); close(rt[1], 2, 1e-9);
  const ci = toArr(outputOf(s, 'ci')); assert.equal(ci.length, 2); close(ci[0].im, -1, 1e-9); close(ci[1].im, 1, 1e-9);
  close(outputOf(s, 'it'), 10, 1e-9);
  close(outputOf(s, 't'), 2 + 5 + 10 + 17, 1e-9);
  close(outputOf(s, 'I'), 9, 1e-8);
  close(outputOf(s, 'I2'), Math.sqrt(Math.PI), 1e-7);
  const d = toArr(outputOf(s, 'd')); close(d[0], 2); close(d[1], 2);
  const fit = toArr(outputOf(s, 'fit')); close(fit[0], 2, 1e-5); close(fit[1], 1, 1e-5);
});

test('Excel export carries values, number formats, fills, borders and the script', async () => {
  const outfile = join(process.cwd(), 'node_modules', '.sailway-test', 'exportExcel.mjs');
  await build({ entryPoints: ['src/exportExcel.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent', external: ['plotly.js-dist-min', 'exceljs'] });
  const { workbookBytes } = await import(pathToFileURL(outfile).href);
  const { default: ExcelJS } = await import('exceljs');
  const text = 'x = [1, 2, 3]\ny = x * 1.23456\ny.Decimals = 2\ny.Unit = "m"\nFormat("B2:B3", BackgroundColor="#ffe8a3", Borders="TRBL")\n';
  const s = store(text);
  assert.equal(s.parseError.value, null);
  const bytes = await workbookBytes(s.workspace.value, s.text.value);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const sheet = wb.getWorksheet('Sheet');
  assert.equal(sheet.getCell('A1').value, 'x');
  assert.equal(sheet.getCell('B1').value, 'y (m)');
  assert.equal(sheet.getCell('A2').value, 1);
  close(sheet.getCell('B3').value, 2.46912, 1e-9);
  assert.equal(sheet.getCell('B3').numFmt, '0.00');
  assert.equal(sheet.getCell('B2').fill.fgColor.argb, 'FFFFE8A3');
  assert.equal(sheet.getCell('B2').border.left.style, 'thin');
  assert.equal(wb.getWorksheet('Workspace text').getCell('A2').value, 'y = x * 1.23456');
});

test('linked data: link, refresh from changed file, missing column, units', async () => {
  const outfile = join(process.cwd(), 'node_modules', '.sailway-test', 'linkedData.mjs');
  await build({ entryPoints: ['src/core/linkedData.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent' });
  const { linkColumns, linkedVariables, refreshLinks, tableFromRows } = await import(pathToFileURL(outfile).href);
  const first = [['Time (s)', 'Temp'], ['0', '20'], ['1', '21.5'], ['2', '23']];
  const s = store('k = 2\n');
  const linked = linkColumns(s.text.value, s.workspace.value, { source: 'data.csv', rows: first });
  assert.deepEqual(linked.added, ['Time', 'Temp']);
  assert.ok(s.replaceFromText(linked.text), s.parseError.value);
  assert.deepEqual(outputOf(s, 'Time').toArray?.() ?? outputOf(s, 'Time'), [0, 1, 2]);
  const time = s.workspace.value.nodes.find((n) => n.outputs.some((o) => o.name === 'Time')).format;
  assert.equal(time.Unit, 's');
  assert.equal(time.Source, 'data.csv');
  assert.equal(time.SourceColumn, 'Time (s)');
  const links = linkedVariables(s.workspace.value);
  assert.equal(links.length, 2);
  // Linking the same file again adds nothing.
  assert.equal(linkColumns(s.text.value, s.workspace.value, { source: 'data.csv', rows: first }).added.length, 0);
  // The file changes: Temp gets a new row, Time loses its header text match case.
  const second = [['time (s)', 'Temp'], ['0', '20'], ['1', '21.5'], ['2', '23'], ['3', '24']];
  const formulaOf = (symbol) => s.workspace.value.nodes.find((n) => n.outputs.some((o) => o.name === symbol)).outputs[0].formula;
  const report = refreshLinks(s.text.value, links, new Map([['data.csv', tableFromRows(second)]]), formulaOf);
  assert.deepEqual(report.updated.sort(), ['Temp', 'Time']);
  assert.ok(s.replaceFromText(report.text), s.parseError.value);
  assert.deepEqual(toArr(outputOf(s, 'Temp')), [20, 21.5, 23, 24]);
  // Nothing changes on a second refresh.
  const again = refreshLinks(s.text.value, linkedVariables(s.workspace.value), new Map([['data.csv', tableFromRows(second)]]), (symbol) => s.workspace.value.nodes.find((n) => n.outputs.some((o) => o.name === symbol)).outputs[0].formula);
  assert.equal(again.updated.length, 0);
  assert.equal(again.unchanged.length, 2);
  // A missing column or file is reported and leaves the data alone.
  const broken = refreshLinks(s.text.value, linkedVariables(s.workspace.value), new Map([['data.csv', tableFromRows([['Other'], ['1']])]]), formulaOf);
  assert.equal(broken.problems.length, 2);
  assert.equal(broken.text, s.text.value);
  assert.equal(refreshLinks(s.text.value, links, new Map(), formulaOf).problems.length, 2);
});

test('linked data: files without a header link by column position', async () => {
  const { linkColumns, tableFromRows, findColumn } = await import(pathToFileURL(join(process.cwd(), 'node_modules', '.sailway-test', 'linkedData.mjs')).href);
  const table = tableFromRows([['1', '2'], ['3', '4']]);
  assert.equal(table.hasHeader, false);
  assert.deepEqual(findColumn(table, '2').items, [2, 4]);
  const s = store('');
  const { text } = linkColumns(s.text.value, s.workspace.value, { source: 'raw.csv', rows: [['1', '2'], ['3', '4']] });
  assert.match(text, /SourceColumn = "2"/);
});

test('reading an Excel workbook gives rows and sheet names', async () => {
  const outfile = join(process.cwd(), 'node_modules', '.sailway-test', 'tableFile.mjs');
  await build({ entryPoints: ['src/tableFile.ts'], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent', external: ['exceljs'] });
  const { readRows } = await import(pathToFileURL(outfile).href);
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet('Run1'); a.addRow(['Speed (m/s)', 'Note']); a.addRow([3.5, 'ok']); a.addRow([{ formula: 'A2*2', result: 7 }, 'twice']);
  const b = wb.addWorksheet('Run2'); b.addRow(['Speed']); b.addRow([9]);
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  const first = await readRows('book.xlsx', bytes);
  assert.deepEqual(first.sheets, ['Run1', 'Run2']);
  assert.deepEqual(first.rows, [['Speed (m/s)', 'Note'], ['3.5', 'ok'], ['7', 'twice']]);
  assert.deepEqual((await readRows('book.xlsx', bytes, 'Run2')).rows, [['Speed'], ['9']]);
  assert.deepEqual((await readRows('t.csv', new TextEncoder().encode('a,b\n1,2\n'))).rows, [['a', 'b'], ['1', '2']]);
});

test('wiring a variable to one defined later moves the definitions into dependency order', () => {
  const s = store('a = 2\ny = a * 10\nz = 5\n');
  const y = s.workspace.value.nodes.find((n) => n.outputs.some((o) => o.name === 'y'));
  const z = s.workspace.value.nodes.find((n) => n.outputs.some((o) => o.name === 'z'));
  const input = y.inputs.find((cell) => cell.name === 'a');
  s.connect({ nodeId: z.id, cellId: 'result' }, { nodeId: y.id, cellId: input.id });
  assert.equal(s.parseError.value, null);
  const lines = s.text.value.split('\n').filter((l) => /^[a-z] =/.test(l));
  assert.ok(lines.findIndex((l) => l.startsWith('z =')) < lines.findIndex((l) => l.startsWith('y =')), s.text.value);
  assert.equal(outputOf(s, 'y'), 50);
});

test('large values: output column summarises, evaluation stays fast, nodes draw at most the cell limit', async () => {
  const t0 = performance.now();
  const s = store('x = range(0, 10, 0.0001)\ny = sin(x) .* x\n');
  assert.ok(performance.now() - t0 < 2000, 'evaluating 100,001 points should not take seconds');
  assert.equal(s.parseError.value, null);
  const line = s.lineOutputs.value.find((o) => o.line === 1).text;
  assert.match(line, /^\[0, 1e-4, .*…, 9\.99999999999\] {2}\(100001 values\)$/);
  assert.equal(calc.previewValue([1, 2, 3]), '[1, 2, 3]');
  const grid = await bundle('src/core/grid.ts', 'grid');
  assert.deepEqual(grid.visibleShape(100001, 1), { rows: 20, cols: 1, truncated: true });
  assert.deepEqual(grid.visibleShape(5, 5), { rows: 4, cols: 5, truncated: true });
  assert.deepEqual(grid.visibleShape(3, 3), { rows: 3, cols: 3, truncated: false });
  grid.setCellRenderLimit(100);
  assert.deepEqual(grid.visibleShape(5, 5), { rows: 5, cols: 5, truncated: false });
  grid.setCellRenderLimit(20);
  assert.deepEqual(grid.valueSize(s.workspace.value.nodes.find((n) => n.id === 'calc-x').outputs[0].value), { rows: 100001, cols: 1 });
});

test('pausing stores typed text without evaluating; resuming evaluates it', () => {
  const s = store('a = 2\nb = a * 3\n');
  s.setPaused(true);
  s.typeText('a = 5\nb = a * 3\n');
  assert.equal(s.text.value, 'a = 5\nb = a * 3\n');
  assert.equal(outputOf(s, 'b'), 6, 'still the old value while paused');
  s.setPaused(false);
  assert.equal(outputOf(s, 'b'), 15);
  s.setPaused(true);
  s.typeText('a = 7\nb = a * 3\n');
  // A canvas edit while paused evaluates the typed text first, so it is never lost.
  s.setVariableFormat(['calc-b'], { Unit: 'm' });
  assert.match(s.text.value, /^a = 7/);
  assert.equal(outputOf(s, 'b'), 21);
});

test('dense line graphs use WebGL and drop markers', async () => {
  const plots = await bundle('src/core/plots.ts', 'plots');
  const s = store('x = range(0, 10, 0.001)\nGraph(x)\n');
  const plot = s.workspace.value.plots[0];
  const figure = plots.makePlotFigure(plot, s.workspace.value);
  assert.equal(figure.data[0].type, 'scattergl');
  assert.equal(figure.data[0].mode, 'lines');
});

const sessions = await bundle('src/session.ts', 'session');
const memory = () => {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
};
const unload = (stores) => sessions.endSession(stores);

test('fresh startup: a reload keeps the workspace, a new or duplicated tab gets its own', () => {
  const local = memory(), tab = { local, session: memory() };
  const first = sessions.startSession('fresh', tab);
  unload(tab);
  assert.equal(sessions.startSession('fresh', tab).slot, first.slot);
  // No unload before the next start: the session storage was copied from a page that is still open.
  assert.notEqual(sessions.startSession('fresh', tab).slot, first.slot);
  assert.notEqual(sessions.startSession('fresh', { local, session: memory() }).slot, first.slot);
});

test('project startup reuses one slot and takes over the old draft', () => {
  const local = memory();
  local.setItem('sailway:draft', 'x = 1\n');
  const { slot } = sessions.startSession('project', { local, session: memory() });
  assert.equal(slot, sessions.PROJECT_SLOT);
  assert.equal(sessions.readRecord(slot, { local, session: memory() }).text, 'x = 1\n');
  assert.equal(local.getItem('sailway:draft'), null);
});

test('temporary workspaces: only unsaved work is listed and numbered', () => {
  const stores = { local: memory(), session: memory() };
  const patch = (text, saved = '\n', hasFile = false, name = null) => ({ text, saved, hasFile, name });
  assert.equal(sessions.writeRecord('s-a', patch('\n'), stores), null);
  assert.equal(sessions.writeRecord('s-b', patch('x = 1\n'), stores).n, 1);
  assert.equal(sessions.writeRecord('s-c', patch('y = 2\n'), stores).n, 2);
  // An untouched template and a saved file are kept for reload but are not temporary work.
  sessions.writeRecord('s-d', patch('z = 3\n', 'z = 3\n', false, 'Untitled - Motion.sail'), stores);
  sessions.writeRecord('s-e', patch('w = 4\n', 'w = 4\n', true, 'test.sail'), stores);
  assert.deepEqual(sessions.listTemporary(stores).map((r) => sessions.recordLabel(r)).sort(), ['New workspace 1', 'New workspace 2']);
  sessions.writeRecord('s-b', patch('x = 1\n', 'x = 1\n', true, 'a.sail'), stores);
  assert.deepEqual(sessions.listTemporary(stores).map((r) => r.id), ['s-c']);
});

test('quantities are typed values, even beside a variable with the unit name', () => {
  assert.equal(sheet.entrySource('3m/s'), '3 m / s');
  assert.equal(sheet.entrySource('3kg'), '3 kg');
  assert.equal(sheet.entrySource('"3m/s"'), '"3m/s"');
  assert.equal(sheet.entrySource('trial 1'), '"trial 1"');
  const s = store('m = 3 kg\nv = [15 m/s, 14 m/s]\nKE = 0.5 * m * v.^2\nd = 1/2 m v^2\n');
  assert.equal(s.parseError.value, null);
  assert.equal(s.lineOutputs.value[2].text, '[337.5 J, 294 J]');
  const cols = sheet.sheetColumns(s.workspace.value);
  assert.equal(cols[1].literal, true);
  assert.equal([...sheet.writeBlock([cols[1]], 0, 2, [['14.5m/s']]).values()][0], '[15 m / s,14 m / s,14.5 m / s]');
  // A letter glued to a number still multiplies the variable.
  const glued = store('t = 5\ny = 2t\n');
  assert.equal(glued.lineOutputs.value[1].text, '10');
});

test('renaming a variable leaves units of the same letter alone', () => {
  const s = store('v = 3 m / s\nm = 3 kg\np = m * v\n');
  s.setVariableName('calc-m', 'mass');
  assert.equal(s.text.value, 'v = 3 m / s\nmass = 3 kg\np = mass * v\n');
});

test('display names and their symbols', () => {
  assert.equal(sheet.symbolFromLabel('Kinetic Energy (J)', new Set()), 'KE');
  assert.equal(sheet.symbolFromLabel('Kinetic Energy', new Set(['KE'])), 'ans');
  const s = store('KE = 3\n');
  s.setVariableLabel('calc-KE', 'Kinetic Energy (J)');
  assert.match(s.text.value, /KE\.name = "Kinetic Energy \(J\)"/);
  assert.equal(sheet.sheetColumns(s.workspace.value)[0].label, 'Kinetic Energy (J)');
  s.setVariableLabel('calc-KE', '');
  assert.equal(sheet.sheetColumns(s.workspace.value)[0].label, 'KE');
});

test('pasted blocks with a header row are recognised', () => {
  assert.equal(sheet.hasHeaderRow([['Time (s)', 'Speed'], ['1', '3m/s']]), true);
  assert.equal(sheet.hasHeaderRow([['1', '2'], ['3', '4']]), false);
  assert.equal(sheet.hasHeaderRow([['alice'], ['bob']]), false);
});

test('blank cells stay blank and are left out of statistics', () => {
  const s = store('v = [2, "", 6]\nd = v * 2\na = AVERAGE(v)\nm = mean(v)\nt = sum(v)\nn = COUNT(v)\nr = cumsum(v)\nhi = max(v)\nw = ["a", "", "c"]\nq = [15 m/s, "", 5 m/s]\nqm = mean(q)\ng = [[1, "a"], ["", ""], [3, "c"]]\n');
  assert.equal(s.parseError.value, null);
  const output = (line) => s.lineOutputs.value[line].text;
  assert.equal(output(1), '[4, NaN, 12]');
  assert.equal(output(2), '4');
  assert.equal(output(3), '4');
  assert.equal(output(4), '8');
  assert.equal(output(5), '2');
  assert.equal(output(6), '[2, NaN, 8]');
  assert.equal(output(7), '6');
  assert.equal(output(10), '10 m / s');
  const cols = sheet.sheetColumns(s.workspace.value);
  const values = (name, sub = 0) => cols.filter((c) => c.name === name)[sub];
  assert.equal(sheet.cellText(values('v'), 1), '');
  assert.equal(sheet.cellText(values('d'), 1), '');
  assert.equal(sheet.cellText(values('q'), 1), '');
  assert.equal(sheet.cellText(values('w'), 1), '');
  assert.equal(values('g', 1).values[1], '');
  assert.equal(sheet.toCsv([values('v'), values('d')]), 'v,d\n2,4\n,\n6,12\n');
  // Clearing a middle cell blanks it instead of writing a zero.
  assert.equal([...sheet.clearBlock([values('v')], 0, 0, 0, 0).values()][0], '["","",6]');
});

test('statistics by matrix dimension and fits skip blank cells', () => {
  const s = store('M = [[1, 2], ["", 4], [5, ""]]\nc = mean(M, 1)\nr = sum(M, 2)\nx = [1, 2, "", 4]\ny = [3, 5, 100, 9]\np = polyfit(x, y, 1)\n');
  assert.equal(s.parseError.value, null);
  assert.equal(s.lineOutputs.value[1].text, '[3, 3]');
  assert.equal(s.lineOutputs.value[2].text, '[3, 4, 5]');
  const p = sheet.sheetColumns(s.workspace.value).find((c) => c.name === 'p').values;
  assert.ok(Math.abs(p[0] - 2) < 1e-9 && Math.abs(p[1] - 1) < 1e-9);
});

const fitsModule = await bundle('src/core/fits.ts', 'fits');
const plotsModule = await bundle('src/core/plots.ts', 'plots');

test('trendlines report the equation and R squared, leaving blanks out', () => {
  const line = fitsModule.fitData('linear', [0, 1, 2, NaN, 4], [1, 3, 5, 7, 9]);
  assert.equal(line.equation, 'y = 2x + 1');
  assert.equal(line.r2, 1);
  assert.equal(fitsModule.fitData('quadratic', [-1, 0, 1, 2], [1, 0, 1, 4]).predict(3).toFixed(6), '9.000000');
  assert.equal(fitsModule.fitData('power', [1, 2, 4], [3, 12, 48]).equation, 'y = 3·x^2');
  assert.equal(fitsModule.fitData('exponential', [0, 1, 2], [2, 2 * Math.E, 2 * Math.E ** 2]).equation, 'y = 2·e^(1x)');
  assert.throws(() => fitsModule.fitData('power', [0, 1], [1, 2]), /above zero/);
});

test('a chart keeps its trendline and error bars in the text and draws them', () => {
  const s = store('t = [0, 1, 2]\nd = [1, 3, 5]\nGraph1 = Graph(d, x=t)\nsd = [0.1, 0.2, 0.3]\n');
  const [plot] = s.workspace.value.plots;
  s.updatePlot(plot.id, { fit: 'linear', errorY: 'sd', errorX: '5%' });
  // The graph moved below the error bar data it now uses.
  assert.match(s.text.value, /sd = \[0\.1, 0\.2, 0\.3\]\nGraph1 = Graph\(d, x=t[^\n]*fit="linear", errorY=sd, errorX="5%"/);
  const saved = s.workspace.value.plots[0];
  assert.deepEqual([saved.fit, saved.errorY, saved.errorX], ['linear', 'sd', '5%']);
  const figure = plotsModule.makePlotFigure(saved, s.workspace.value);
  assert.deepEqual(figure.data[0].error_y.array, [0.1, 0.2, 0.3]);
  assert.equal(figure.data[0].error_x.value, 5);
  assert.equal(figure.data.length, 2);
  assert.match(figure.layout.annotations[0].text, /y = 2x \+ 1<br>R² = 1/);
  s.updatePlot(saved.id, { series: [{ ySymbol: 'sd', label: '', color: '#d9534f', fit: 'linear', errorY: '0.5' }] });
  assert.match(s.text.value, /Series\(sd, "", "#d9534f", fit="linear", errorY=0\.5\)/);
  assert.equal(s.workspace.value.plots[0].series[0].errorY, '0.5');
  s.removeNodes([s.workspace.value.nodes.find((node) => node.outputs[0]?.name === 't').id]);
  assert.equal(s.workspace.value.plots.length, 0);
});

test('fits accept quantities and work in the unit of the first value', () => {
  const s = store('t = [0, 1, 2] s\nx = [1, 3, 5] m\np = polyfit(t, x, 1)\nr = rsquared(x, polyval(p, t))\n');
  const value = (name) => s.workspace.value.nodes.find((node) => node.outputs[0]?.name === name).outputs[0];
  assert.deepEqual(value('p').value.map((v) => Number(v.toFixed(9))), [2, 1]);
  assert.equal(Number(value('r').value.toFixed(9)), 1);
});

const tools = await bundle('src/core/columnTools.ts', 'columnTools');

test('a column formula works row by row', () => {
  const columns = new Set(['d', 't']);
  assert.equal(tools.elementwise('d / t', columns), 'd ./ t');
  assert.equal(tools.elementwise('0.5 * d^2 / 3', columns), '0.5 * d .^ 2 / 3');
  assert.equal(tools.elementwise('d * 2 + 5 m', columns), 'd * 2 + 5 m');
  const s = store('d = [2, 4, 9] m\nt = [1, 2, 3] s\nv = ' + tools.elementwise('d / t', columns) + '\n');
  assert.deepEqual(sheet.sheetColumns(s.workspace.value).find((c) => c.name === 'v').values.map((v) => v.toNumber('m/s')), [2, 2, 3]);
});

test('sorting keeps the rows of a table together and puts blanks last', () => {
  const s = store('t = [3, 1, "", 2]\nd = [30, 10, 0, 20]\nname = ["c", "a", "z", "b"]\nv = d * 2\n');
  const columns = sheet.sheetColumns(s.workspace.value);
  const result = tools.sortTable(columns, columns[0], false);
  assert.deepEqual(result.moved, ['t', 'd', 'name']);
  assert.deepEqual(result.stayed, []);
  for (const item of result.formulas) s.setCellFormula(item.nodeId, item.cellId, item.formula);
  assert.match(s.text.value, /t = \[1,2,3,""\]\nd = \[10,20,30,0\]\nname = \["a","b","c","z"\]/);
  const down = tools.sortTable(sheet.sheetColumns(s.workspace.value), sheet.sheetColumns(s.workspace.value)[3], true);
  assert.equal(down.formulas[1].formula, '[30,20,10,0]');
  const u = store('t = [3, 1, 2] s\nx = [9, 8, 7]\n');
  const withUnit = tools.sortTable(sheet.sheetColumns(u.workspace.value), sheet.sheetColumns(u.workspace.value)[0], false);
  assert.deepEqual(withUnit.formulas.map((item) => item.formula), ['[1,2,3] s', '[8,7,9]']);
});

test('filtering copies the matching rows and statistics are written as named values', () => {
  const s = store('t = [0, 1, 2, 3] s\nrun = ["a", "b", "a", "b"]\nd = [1, "", 5, 7]\n');
  let columns = sheet.sheetColumns(s.workspace.value);
  const byTime = tools.filterDefinitions(columns, columns[0], '≥', '2', new Set(['t', 'run', 'd']));
  s.replaceFromText(`${s.text.value}${byTime.lines.join('\n')}\n`);
  columns = sheet.sheetColumns(s.workspace.value);
  const values = (name) => columns.find((c) => c.name === name).values;
  assert.deepEqual(values('d_f'), [5, 7]);
  assert.deepEqual(values('run_f'), ['a', 'b']);
  const byRun = tools.filterDefinitions(columns, columns.find((c) => c.name === 'run'), '=', 'a', new Set(columns.map((c) => c.name)));
  s.replaceFromText(`${s.text.value}${byRun.lines.join('\n')}\n`);
  columns = sheet.sheetColumns(s.workspace.value);
  assert.deepEqual(values(byRun.names[2]), [1, 5]);
  const stats = tools.statDefinitions([columns.find((c) => c.name === 'd'), columns.find((c) => c.name === 'run')], ['mean', 'max'], new Set());
  assert.deepEqual(stats.lines, ['d_mean = mean(d)', 'd_max = max(d)']);
  assert.deepEqual(tools.selectionStats([1, NaN, 'x', 5]), { count: 2, sum: '6', average: '3', min: '1', max: '5' });
});

const importer = await bundle('src/core/importData.ts', 'importData');

test('a data file with a title block, units row and gaps imports as named columns', () => {
  const csv = 'Lab 3 export\n\nTime;Temp;Run name;Note\ns;°C;;\n0;20,5;a;x\n1;NA;b;\n2;1.022,5;c;z\n';
  const delimiter = importer.detectDelimiter(csv);
  assert.equal(delimiter, ';');
  const rows = importer.parseDelimited(csv, delimiter);
  const options = importer.guessOptions(rows, delimiter);
  assert.deepEqual(options, { skip: 1, header: true, unitsRow: true, decimalComma: true });
  const columns = importer.describeColumns(rows, options);
  assert.deepEqual(columns.map((c) => [c.name, c.unit, c.type]), [['Time', 's', 'number'], ['Temp', '°C', 'number'], ['Run name', '', 'text'], ['Note', '', 'text']]);
  columns[3].include = false;
  const lines = importer.importDefinitions(rows, options, columns, new Set());
  assert.deepEqual(lines, ['Time = [0,1,2]', 'Time.Unit = "s"', 'Temp = [20.5,"",1022.5]', 'Temp.Unit = "°C"', 'Rn = ["a","b","c"]', 'Rn.name = "Run name"']);
  const s = store(`${lines.join('\n')}\n`);
  assert.deepEqual(sheet.sheetColumns(s.workspace.value).map((c) => c.label), ['Time', 'Temp', 'Run name']);
});

test('headers with units in brackets and thousands separators are understood', () => {
  const rows = importer.parseDelimited('Mass (kg),"Count"\n1.5,"1,200"\n2,oops\n3,4\n4,5\n5,6\n6,7\n', ',');
  const options = importer.guessOptions(rows, ',');
  assert.equal(options.unitsRow, false);
  const columns = importer.describeColumns(rows, options);
  assert.deepEqual(columns.map((c) => [c.name, c.unit]), [['Mass', 'kg'], ['Count', '']]);
  assert.equal(importer.unreadable(rows, options, columns), 1);
  assert.equal(importer.importDefinitions(rows, options, columns, new Set())[2], 'Count = [1200,"",4,5,6,7]');
});

const calculator = await bundle('src/core/calculator.ts', 'calculator');

test('number formats change the output panel from the line they are set on', () => {
  const s = store('a = 2 / 3\nNumberFormat("number", 3)\nb = [a, 2]\nc = a * 3 m\nNumberFormat("percent")\nd = a\ne = a\ne.NumberFormat = "scientific"\nNumberFormat("general")\nf = a\n');
  const out = s.lineOutputs.value.map((entry) => entry.text);
  assert.equal(out[0], '0.66666666666667');
  assert.equal(out[2], '[0.667, 2.000]');
  assert.equal(out[3], '2.000 m');
  assert.equal(out[5], '66.7%');
  assert.equal(out[6], '6.67e-1');
  assert.equal(out[9], '0.66666666666667');
  const own = store('ratios = [0.5, 0.25]\nratios.NumberFormat = "number"\n');
  assert.equal(own.lineOutputs.value[0].text, '[0.50, 0.25]');
});

test('the project number format is one line at the top, beside the angle unit', () => {
  const text = 'AngleMode("degrees")\nx = 1\n';
  const set = calculator.writeNumberFormat(text, { NumberFormat: 'percent', Decimals: 2 });
  assert.equal(set, 'AngleMode("degrees")\nNumberFormat("percent", 2)\nx = 1\n');
  assert.deepEqual(calculator.readNumberFormat(set), { NumberFormat: 'percent', Decimals: 2 });
  assert.equal(calculator.writeNumberFormat(set, {}), text);
  const first = calculator.writeNumberFormat('x = 1\n', { NumberFormat: 'number' });
  assert.equal(calculator.readAngleMode(calculator.writeAngleMode(first, 'degrees')), 'degrees');
  assert.equal(store(first).parseError.value, null);
});
