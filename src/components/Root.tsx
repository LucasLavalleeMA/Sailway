import { useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { expandWindow } from '../desktop';
import { newSlot, saveSession, type Session } from '../session';
import { App } from './App';
import { loadDocument, type OpenDocument, type Shell } from './shell';

const EXPANDED_KEY = 'sailway:session-expanded';

/** Holds the open documents and shows the active one, in the full app or the scratchpad layout. */
export function Root({ session, scratchpad }: { session: Session; scratchpad: boolean }) {
  const tabs = useSignal(session.tabs);
  const active = useSignal(session.slot);
  const expanded = useSignal(sessionStorage.getItem(EXPANDED_KEY) === '1');
  const documents = useRef(new Map<string, OpenDocument>());
  // Switching tabs remounts the view; a document moving to a new slot must not.
  const mounted = useRef({ slot: session.slot, key: 0 });

  let doc = documents.current.get(active.value);
  if (!doc) {
    doc = loadDocument(active.value);
    documents.current.set(active.value, doc);
  }

  const show = (slot: string, list = tabs.peek()) => {
    tabs.value = list;
    active.value = slot;
    saveSession({ slot, tabs: list });
  };
  const shell: Shell = {
    scratchpad,
    compact: scratchpad && !expanded.value,
    tabs: tabs.value,
    active: active.value,
    openTab: (slot) => show(slot, tabs.peek().includes(slot) ? tabs.peek() : [...tabs.peek(), slot]),
    selectTab: (slot) => show(slot),
    closeTab: (slot) => {
      const list = tabs.peek();
      if (!list.includes(slot)) return;
      documents.current.delete(slot);
      const rest = list.filter((item) => item !== slot);
      if (slot !== active.peek()) { show(active.peek(), rest); return; }
      // Closing the last tab leaves an empty one, as Notepad does.
      const next = rest[Math.min(list.indexOf(slot), rest.length - 1)] ?? newSlot();
      show(next, rest.length ? rest : [next]);
    },
    moveSlot: (from, to) => {
      // The mounted view now holds another workspace (New or Open); it keeps its history under the new slot.
      const current = documents.current.get(from);
      if (current) { documents.current.delete(from); documents.current.set(to, current); }
      if (mounted.current.slot === from) mounted.current = { slot: to, key: mounted.current.key };
      show(active.peek() === from ? to : active.peek(), tabs.peek().map((item) => (item === from ? to : item)));
    },
    expand: () => {
      sessionStorage.setItem(EXPANDED_KEY, '1');
      expanded.value = true;
      void expandWindow();
    },
  };

  if (mounted.current.slot !== active.value) mounted.current = { slot: active.value, key: mounted.current.key + 1 };

  return <App key={mounted.current.key} doc={doc} shell={shell} />;
}
