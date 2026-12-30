import * as math from 'mathjs';

/**
 * How numbers are shown below the line. `NumberFormat("percent", 2)` sets the default for the lines
 * after it, and `x.NumberFormat` / `x.Decimals` override it for one variable. Display only: values keep
 * their full precision in calculations.
 */
export type NumberStyle = 'general' | 'number' | 'percent' | 'scientific';
export interface NumberDisplay { NumberFormat?: NumberStyle; Decimals?: number }

export const NUMBER_STYLES: NumberStyle[] = ['general', 'number', 'percent', 'scientific'];

const CALL = /^\s*NumberFormat\s*\(([^()]*)\)\s*(?:#.*)?$/;
const ARGUMENTS = /^\s*(?:(?:"([a-z]+)"|'([a-z]+)')\s*(?:,\s*(\d+)\s*)?)?$/i;

/** Parses `NumberFormat("number", 3)`; returns null when the line is not a NumberFormat call. */
export function parseNumberFormatLine(line: string): NumberDisplay | null {
  const call = CALL.exec(line);
  if (!call) return null;
  const match = ARGUMENTS.exec(call[1]);
  const style = (match?.[1] ?? match?.[2] ?? 'general').toLowerCase() as NumberStyle;
  const decimals = match?.[3] === undefined ? undefined : Number(match[3]);
  if (!match || !NUMBER_STYLES.includes(style) || (decimals !== undefined && decimals > 12)) {
    throw new Error('Use NumberFormat("general", "number", "percent" or "scientific"), optionally with 0 to 12 decimals');
  }
  return { ...(style === 'general' ? {} : { NumberFormat: style }), ...(decimals === undefined ? {} : { Decimals: decimals }) };
}

/** A variable's own format, else the default in force on its line. */
export function effectiveDisplay(own: NumberDisplay | undefined, fallback: NumberDisplay): NumberDisplay {
  if (own?.NumberFormat) return { NumberFormat: own.NumberFormat, Decimals: own.Decimals };
  return { ...fallback, ...(own?.Decimals === undefined ? {} : { Decimals: own.Decimals }) };
}

/**
 * A function that writes a value (number, quantity, vector or matrix) in the given format.
 * With nothing set it is the full-precision form.
 */
export function numberWriter(display: NumberDisplay): (value: unknown) => string {
  const style = display.NumberFormat ?? 'general', decimals = display.Decimals;
  const full = (value: unknown) => math.format(value as never, { precision: 14 });
  if (style === 'general' && decimals === undefined) return full;
  const one = (percent: boolean) => (item: unknown): string => {
    if (typeof item !== 'number' || !Number.isFinite(item)) return full(item);
    if (style === 'scientific') return item.toExponential(decimals ?? 2);
    if (style === 'percent' && percent) return `${(item * 100).toFixed(decimals ?? 1)}%`;
    return item.toFixed(decimals ?? 2);
  };
  return (value) => {
    if (typeof value === 'string' || typeof value === 'boolean') return full(value);
    // A percentage of a quantity means nothing, so quantities are written as plain decimals.
    const quantity = [math.isMatrix(value) ? value.valueOf() : value].flat(Infinity).some((item) => math.isUnit(item));
    return math.format(value as never, one(!quantity) as never);
  };
}
