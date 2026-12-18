import 'preact';

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements {
      'math-field': HTMLAttributes<HTMLElement>;
    }
  }
}
