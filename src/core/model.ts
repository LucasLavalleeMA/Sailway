import type { PlotSettings } from './plots';

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }

export interface CellModel {
  id: string;
  name: string;
  formula?: string;
  latex?: string;
  value?: unknown;
  error?: string;
  validationError?: string;
}

export interface VariableFormat {
  FontWeight?: 'normal' | 'bold';
  FontAngle?: 'normal' | 'italic';
  FontUnderline?: boolean;
  Color?: string;
  BackgroundColor?: string;
  HorizontalAlignment?: 'left' | 'center' | 'right';
  FontSize?: number;
  Collapsed?: boolean;
  /** Sheet position (1-based) of the variable's block; written as x.Column / x.Row. */
  Column?: number;
  Row?: number;
  /** Number display: x.NumberFormat / x.Decimals / x.AlignDecimal / x.Unit. */
  NumberFormat?: 'general' | 'number' | 'percent' | 'scientific';
  Decimals?: number;
  AlignDecimal?: boolean;
  Unit?: string;
  /** Alignment of the variable's name cell, independent of its values. */
  HeaderAlignment?: 'left' | 'center' | 'right';
  /** Linked data: x.Source (file name), x.SourceColumn (header or 1-based position), x.SourceSheet (Excel sheet). */
  Source?: string;
  SourceColumn?: string;
  SourceSheet?: string;
}

export interface GraphNode {
  id: string;
  title: string;
  position: Point;
  size: Size;
  inputs: CellModel[];
  outputs: CellModel[];
  groupId?: string;
  format?: VariableFormat;
  /** Trigonometry for this definition works in degrees (AngleMode("degrees") above it). */
  angleMode?: 'degrees';
  source?: 'calculator' | 'calculator-view';
  canonicalId?: string;
  parameters?: string[];
  calculatorLine?: number;
  calculatorCommand?: { line: number; alias?: string; name?: string };
}

export interface PortRef { nodeId: string; cellId: string }
export interface Wire { id: string; from: PortRef; to: PortRef }

export interface NodeGroup {
  id: string;
  nodeIds: string[];
  name?: string;
  calculatorLine?: number;
  calculatorAlias?: string;
}

/** What can be drawn along with a series. */
export interface SeriesExtras {
  /** Trendline type, such as `linear`. */
  fit?: string;
  /** Error bar sizes: a variable's symbol, a number, or a percentage such as `5%`. */
  errorY?: string;
  errorX?: string;
}

export interface PlotSeries extends SeriesExtras { ySymbol: string; label: string; color: string }

export interface PlotGraph extends SeriesExtras {
  id: string;
  alias?: string;
  line: number;
  title: string;
  xSymbol: string;
  ySymbol: string;
  series: PlotSeries[];
  position: Point;
  size: Size;
  /** Where the graph sits on the sheet, snapped to cells: top-left cell and size in cells (0-based). */
  sheet?: { col: number; row: number; cols: number; rows: number };
  settings: PlotSettings;
}

/** Decoration of one sheet cell, independent of the variable that occupies it. */
export interface CellFormat {
  alignment?: 'left' | 'center' | 'right';
  textColor?: string;
  fillColor?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  borderStyle?: 'solid' | 'dashed' | 'dotted' | 'double';
  borderColor?: string;
  borders?: { top: boolean; right: boolean; bottom: boolean; left: boolean };
}

export interface GridRange { x: number; y: number; width: number; height: number }

export interface Workspace {
  nodes: GraphNode[];
  wires: Wire[];
  groups: NodeGroup[];
  plots?: PlotGraph[];
  /** Per-cell decoration keyed "column,row" (0-based sheet coordinates). */
  cellFormats?: Record<string, CellFormat>;
  /** Custom sheet column widths in pixels, keyed by 0-based column. */
  columnWidths?: Record<string, number>;
}
