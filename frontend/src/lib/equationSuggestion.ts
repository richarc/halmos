/**
 * "Describe an equation…", suggested when a `$$` that opens an equation is
 * typed on a line of its own. Someone writing the equation by hand types the
 * same `$$`, so only Tab or a click takes it: Return stays a new line.
 */

import {
  acceptCompletion,
  closeCompletion,
  currentCompletions,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { EditorState, Prec, type Extension } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'
import { opensEquation } from './equationContext'

const EQUATION = 'equation'

/** Row class, so the empty type icon can be hidden. */
export function equationOptionClass(c: Completion): string {
  return c.type === EQUATION ? 'cm-equation-option' : ''
}

function suggested(view: EditorView): boolean {
  return currentCompletions(view.state).some((c) => c.type === EQUATION)
}

/**
 * `open` receives the range of the `$$`, which stays in the text. Place this
 * before basicSetup: the completion list binds Return at the same precedence,
 * and the first one wins.
 */
export function equationSuggestion(enabled: () => boolean, open: (from: number, to: number) => void): Extension {
  const source = ({ state, pos }: CompletionContext): CompletionResult | null => {
    const line = state.doc.lineAt(pos)
    // The line first: opensEquation parses everything above the cursor.
    if (line.text !== '$$' || pos !== line.to || !enabled()) return null
    if (!opensEquation(state.doc.toString(), line.number)) return null
    const option: Completion = {
      label: 'Describe an equation…',
      type: EQUATION,
      apply: (view, _option, from, to) => {
        closeCompletion(view)
        open(from, to)
      },
    }
    return { from: line.from, options: [option], filter: false }
  }
  const keys = keymap.of([
    {
      key: 'Tab',
      run: (view) => {
        if (!suggested(view)) return false
        // Refused in the list's first moments; Tab must not leave the editor then.
        acceptCompletion(view)
        return true
      },
    },
    {
      key: 'Enter',
      run: (view) => {
        if (suggested(view)) closeCompletion(view)
        return false
      },
    },
  ])
  return [Prec.highest(keys), EditorState.languageData.of(() => [{ autocomplete: source }])]
}
