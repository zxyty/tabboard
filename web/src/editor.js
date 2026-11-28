// The code editor (CodeMirror 6), bundled into web/vendor/editor.js by `npm run build` (runs after npm install).
// One editor; each open file keeps its own state (text, undo history, selection). A file the AI changed can be
// reviewed as a diff against its earlier text and accepted or rejected change by change.
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { indentOnInput, bracketMatching, syntaxHighlighting, HighlightStyle, indentUnit } from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { StreamLanguage } from '@codemirror/language';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { unifiedMergeView, getChunks, acceptChunk, rejectChunk } from '@codemirror/merge';
import { tags as t } from '@lezer/highlight';

const style = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: '#c792ea' },
  { tag: [t.string, t.special(t.string)], color: '#a5e075' },
  { tag: [t.number, t.bool, t.null], color: '#f78c6c' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6c7a8e', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#82aaff' },
  { tag: [t.definition(t.variableName), t.definition(t.function(t.variableName))], color: '#ffcb6b' },
  { tag: [t.className, t.typeName], color: '#ffcb6b' },
  { tag: [t.propertyName], color: '#89ddff' },
  { tag: [t.operator, t.punctuation], color: '#9aa7b8' },
]);
const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', backgroundColor: 'transparent', color: '#d7dee8' },
  '.cm-scroller': { fontFamily: '"JetBrains Mono", ui-monospace, "Cascadia Mono", Consolas, monospace', lineHeight: '1.6' },
  '.cm-content': { caretColor: '#e8edf4', padding: '10px 0' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#4b5668', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.03)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#9aa7b8' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(127,220,255,0.18) !important' },
  '.cm-cursor': { borderLeftColor: '#e8edf4' },
  '.cm-changedLine': { backgroundColor: 'rgba(110,231,168,0.08) !important' },
  '.cm-changedText': { background: 'rgba(110,231,168,0.22) !important' },
  '.cm-deletedChunk': { backgroundColor: 'rgba(255,123,123,0.10) !important' },
  '.cm-deletedChunk del': { textDecoration: 'none', background: 'rgba(255,123,123,0.2)' },
  '.cm-chunkButtons button': { fontFamily: 'inherit', fontSize: '12px', borderRadius: '6px', border: '1px solid #2b3546', background: '#141a24', color: '#e8edf4', padding: '2px 8px', marginLeft: '6px', cursor: 'pointer' },
  '.cm-chunkButtons button[name=accept]': { background: '#e8edf4', color: '#0a0d13', borderColor: '#e8edf4' },
}, { dark: true });

const languageFor = (path) => (path.endsWith('.py') ? python() : path.endsWith('.json') ? json() : path.endsWith('.conf') ? StreamLanguage.define(properties) : []);

export function createEditor(parent, { onChange, onReviewDone } = {}) {
  const readOnly = new Compartment(), review = new Compartment(), lang = new Compartment();
  const states = new Map();
  let current = null;
  const base = (path, doc) => EditorState.create({
    doc,
    extensions: [
      lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), history(), indentOnInput(), bracketMatching(),
      highlightSelectionMatches(), syntaxHighlighting(style), indentUnit.of('    '), theme, EditorView.lineWrapping,
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      lang.of(languageFor(path)), readOnly.of(EditorState.readOnly.of(false)), review.of([]),
      // the merge view's per-change buttons, and the search panel, in the page's language
      EditorState.phrases.of({ Accept: '接受', Reject: '撤销', 'Find': '查找', 'Replace': '替换', 'next': '下一个', 'previous': '上一个',
        'all': '全部', 'match case': '区分大小写', 'regexp': '正则', 'by word': '整词', 'replace': '替换', 'replace all': '全部替换', 'close': '关闭' }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && current === path) onChange?.(path, u.state.doc.toString());
        if (u.transactions.some((tr) => tr.isUserEvent('accept') || tr.isUserEvent('revert')) && !getChunks(u.state)?.chunks.length) onReviewDone?.(path);
      }),
    ],
  });
  const view = new EditorView({ parent, state: EditorState.create({ doc: '' }) });
  return {
    view,
    /** Show a file; its state (undo history, selection) is kept while you switch between files. */
    open(path, text) {
      if (current) states.set(current, view.state);
      let s = states.get(path);
      if (!s || s.doc.toString() !== text && !getChunks(s)) s = base(path, text);
      current = path; view.setState(s);
    },
    /** Replace a file's text from outside (an AI edit, a revert); the old text stays reviewable as a diff. */
    set(path, text, { reviewAgainst } = {}) {
      const s = base(path, text);
      const withReview = reviewAgainst != null
        ? s.update({ effects: review.reconfigure(unifiedMergeView({ original: reviewAgainst, mergeControls: true, highlightChanges: true, gutter: true })) }).state
        : s;
      states.set(path, withReview);
      if (current === path) view.setState(withReview);
    },
    /** Number of changes still waiting for accept/reject in the current file. */
    pending() { return getChunks(view.state)?.chunks.length ?? 0; },
    acceptAll() { let c; while ((c = getChunks(view.state)?.chunks[0])) acceptChunk(view, c.fromB); },
    rejectAll() { let c; while ((c = getChunks(view.state)?.chunks[0])) rejectChunk(view, c.fromB); },
    endReview() { view.dispatch({ effects: review.reconfigure([]) }); },
    setReadOnly(on) { view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(on)) }); },
    get path() { return current; },
    text() { return view.state.doc.toString(); },
    focus() { view.focus(); },
  };
}
