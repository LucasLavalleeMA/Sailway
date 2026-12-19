import type { PlotGraph, Workspace } from './core/model';
import { makePlotFigure } from './core/plots';

/** A plot rendered to a PNG data URL (white background, light colors), or undefined if it cannot be drawn. */
export async function plotImage(plot: PlotGraph, workspace: Workspace, width: number, height: number): Promise<string | undefined> {
  try {
    const figure = makePlotFigure(plot, workspace, false);
    const { default: Plotly } = await import('plotly.js-dist-min');
    return await Plotly.toImage({ data: figure.data, layout: { ...figure.layout, autosize: false, width, height } } as never, { format: 'png', width, height, scale: 2 });
  } catch {
    return undefined;
  }
}
