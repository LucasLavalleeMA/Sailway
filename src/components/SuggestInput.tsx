import { useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import type { JSX } from 'preact';
import { functionSuggestions } from '../core/spreadsheetFunctions';

type Props = Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'onInput' | 'value' | 'onKeyDown' | 'ref'> & {
  value: string;
  /** Called with the new text (typed or completed). */
  onValue: (value: string) => void;
  /** Suggestions only show for formulas. */
  formula: boolean;
  onKeyDown?: (event: KeyboardEvent) => void;
  inputRef?: (element: HTMLInputElement | null) => void;
  wrapperClass?: string;
};

/** Text input that offers function names while a formula is typed (type two letters; Tab or Enter completes). */
export function SuggestInput({ value, onValue, formula, onKeyDown, inputRef, wrapperClass, onBlur, onFocus, ...rest }: Props) {
  const caret = useSignal(0);
  const open = useSignal(false);
  const highlight = useSignal(-1);
  const element = useRef<HTMLInputElement | null>(null);
  const suggestions = open.value && formula ? functionSuggestions(value, caret.value) : undefined;

  const complete = (name: string) => {
    if (!suggestions) return;
    const tail = value.slice(suggestions.end);
    const next = `${value.slice(0, suggestions.start)}${name}${tail.startsWith('(') ? '' : '('}${tail}`;
    const position = suggestions.start + name.length + 1;
    onValue(next);
    caret.value = position;
    highlight.value = -1;
    requestAnimationFrame(() => { element.current?.focus(); element.current?.setSelectionRange(position, position); });
  };

  return (
    <span class={`suggest-wrap ${wrapperClass ?? ''}`}>
      <input
        {...rest}
        value={value}
        ref={(node) => { element.current = node; inputRef?.(node); }}
        onFocus={(event) => { open.value = true; caret.value = event.currentTarget.selectionStart ?? 0; onFocus?.(event); }}
        onBlur={(event) => { open.value = false; highlight.value = -1; onBlur?.(event); }}
        onInput={(event) => { caret.value = event.currentTarget.selectionStart ?? event.currentTarget.value.length; highlight.value = -1; onValue(event.currentTarget.value); }}
        onClick={(event) => { caret.value = event.currentTarget.selectionStart ?? 0; }}
        onKeyUp={(event) => { caret.value = event.currentTarget.selectionStart ?? 0; }}
        onKeyDown={(event) => {
          if (suggestions) {
            const count = suggestions.matches.length;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault(); event.stopPropagation();
              highlight.value = event.key === 'ArrowDown' ? (highlight.value + 1) % count : highlight.value <= 0 ? count - 1 : highlight.value - 1;
              return;
            }
            if (event.key === 'Tab' || (event.key === 'Enter' && highlight.value >= 0)) {
              event.preventDefault(); event.stopPropagation();
              complete(suggestions.matches[Math.min(count - 1, Math.max(0, highlight.value))]);
              return;
            }
          }
          onKeyDown?.(event);
        }}
      />
      {suggestions && (
        <div class="formula-suggestions" role="listbox" aria-label="Function suggestions">
          {suggestions.matches.map((name, index) => (
            <button type="button" role="option" aria-selected={highlight.value === index} key={name} onMouseDown={(event) => { event.preventDefault(); complete(name); }}>{name}()</button>
          ))}
        </div>
      )}
    </span>
  );
}
