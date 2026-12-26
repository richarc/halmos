<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { EditorView, minimalSetup } from 'codemirror'
  import { Decoration, WidgetType, type DecorationSet } from '@codemirror/view'
  import { Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state'

  interface Mark {
    from: number
    to: number
  }

  interface Props {
    value: string
    /** What differs from the version before; from === to is a removal. */
    marks: Mark[]
    disabled: boolean
    /** The author changed the text. */
    onedit: () => void
  }

  let { value = $bindable(), marks, disabled, onedit }: Props = $props()

  class Removed extends WidgetType {
    toDOM() {
      const caret = document.createElement('span')
      caret.className = 'latex-removed'
      caret.title = 'Something was removed here'
      caret.setAttribute('role', 'img')
      caret.setAttribute('aria-label', caret.title)
      return caret
    }
  }
  // <mark>, so that the change is in the markup and not only in its colours.
  const changed = Decoration.mark({ tagName: 'mark', class: 'latex-changed' })
  const removed = Decoration.widget({ widget: new Removed() })

  const decorate = (ranges: Mark[]): DecorationSet =>
    Decoration.set(ranges.map(({ from, to }) => (from === to ? removed.range(from) : changed.range(from, to))))

  const setMarks = StateEffect.define<Mark[]>()
  const markField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(shown, tr) {
      if (tr.docChanged) shown = Decoration.none
      for (const effect of tr.effects) if (effect.is(setMarks)) shown = decorate(effect.value)
      return shown
    },
    provide: (field) => EditorView.decorations.from(field),
  })

  // As Editor.svelte: every colour is a variable, so a theme needs no
  // reconfiguration.
  const theme = EditorView.theme({
    '&': { backgroundColor: 'var(--editor-bg)', color: 'var(--editor-fg)', fontSize: '12px', maxHeight: '30vh' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: 1.5, overflow: 'auto' },
    '.cm-content': { caretColor: 'var(--editor-caret)', padding: '8px 4px' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--editor-caret)' },
    '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
      { backgroundColor: 'var(--editor-selection)' },
  })

  const editable = new Compartment()
  const editing = (on: boolean): Extension => [EditorView.editable.of(on), EditorState.readOnly.of(!on)]

  const newState = (doc: string): EditorState =>
    EditorState.create({
      doc,
      extensions: [
        minimalSetup,
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': 'LaTeX', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off',
        }),
        theme,
        markField,
        editable.of([]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          value = update.state.doc.toString()
          onedit()
        }),
      ],
    })

  let host: HTMLElement
  let view: EditorView | undefined = $state.raw()
  // The marks last drawn. The same ones are not drawn again: the author's
  // typing has cleared them.
  let drawn: Mark[] | undefined

  onMount(() => {
    const created = new EditorView({ parent: host, state: newState(untrack(() => value)) })
    view = created
    return () => created.destroy()
  })

  $effect(() => {
    if (!view) return
    // Another version is a new state, so Undo never brings back the last one's text.
    if (!view.state.toText(value).eq(view.state.doc)) view.setState(newState(value))
    const effects: StateEffect<unknown>[] = [editable.reconfigure(editing(!disabled))]
    if (marks !== drawn) effects.push(setMarks.of(marks))
    drawn = marks
    view.dispatch({ effects })
  })
</script>

<div class="latex-box" class:disabled bind:this={host}></div>
