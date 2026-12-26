<script lang="ts" module>
  export type { EquationResult } from './lib/equationVersions'
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
  import type { EquationRequest } from '../bindings/hermes'
  import { EquationService } from '../bindings/hermes'
  import Dialog from './Dialog.svelte'
  import LatexBox from './LatexBox.svelte'
  import { providerName, type AIProvider } from './lib/aiKey'
  import { askEquation, type AnsweredBy, type ShownForm } from './lib/equationAsk'
  import { equationMessage } from './lib/equationMessages'
  import {
    correctedVersion,
    editedVersion,
    equationResult,
    firstRequest,
    firstVersion,
    isEdited,
    updateRequest,
    type Asked,
    type EquationResult,
    type Version,
  } from './lib/equationVersions'
  import { fitDisplayMath } from './lib/fitMath'

  interface Props {
    provider: AIProvider
    /** The preceding paragraph; '' disables the tick box. */
    context: string
    /** Whether the equation goes inside a sentence, and not on lines of its own. */
    inline?: boolean
    /** The AI-use record's file name, '' for an untitled document. */
    recordName: string
    /** What the parent has to say, shown above the buttons. */
    problem: string
    oninsert: (result: EquationResult) => void
    /** Whether an equation has been shown, so that closing must ask. */
    onshown: (shown: boolean) => void
    /** The key is missing or was refused; the window stays as it is. True when
        another key has been stored since, so that asking again is enough. */
    onrefused: () => Promise<boolean>
    /** The provider answered, so it takes the key. */
    onaccepted: () => void
    oncancel: () => void
  }

  const { provider, context, inline = false, recordName, problem, oninsert, onshown, onrefused, onaccepted, oncancel }: Props = $props()

  // Read once, so the text shown is the text sent.
  const paragraph = untrack(() => context)
  const name = $derived(providerName(provider))

  // What the author typed. It is kept through every failure, Cancel and Back.
  let description = $state('')
  let useParagraph = $state(false)
  let change = $state('')
  // The correction Back last put in that box.
  let putBack = ''

  // What came back. The step follows from it. `asked` is what the forms or the
  // equation answer; `description` may have been edited since.
  let asked: Asked = $state.raw({ description: '', context: '' })
  let offered: { forms: ShownForm[]; by: AnsweredBy } | null = $state.raw(null)
  let selected = $state(0)
  let versions: Version[] = $state.raw([])
  const current = $derived(versions.at(-1))
  const step = $derived(current ? 'check' : offered ? 'choose' : 'describe')

  let shown = $state(false)
  let discarding = $state(false)
  let waiting = $state(false)
  let failure: { lead?: string; text: string } | null = $state.raw(null)
  // Counts the questions, so an answer to any but the last is ignored.
  let question = 0
  // The box the last one was asked from, for the focus to go back to.
  let askedFrom = 'equation-description'

  const CHOOSE = 'This has a few common forms. Choose one.'
  const UNDRAWN = 'This LaTeX cannot be drawn yet'
  const asking = $derived(`Asking ${name}…`)
  // For screen readers: what has just changed, in the words on the screen.
  const status = $derived.by(() => {
    if (waiting) return asking
    // The failure is an alert of its own.
    if (failure) return ''
    if (current?.latex === null) return UNDRAWN
    if (current) return isEdited(current) ? '' : `${current.form.summary} ${current.form.changed}`.trim()
    return offered ? CHOOSE : ''
  })

  let content: HTMLElement | undefined = $state()

  // After a tick, as in AIKeyDialog: a disabled field cannot take the focus.
  // Without scrolling, as an answer shows from its top.
  async function focusOn(id: string) {
    await tick()
    document.getElementById(id)?.focus({ preventScroll: true })
  }
  const stepField = () =>
    step === 'check' ? 'equation-change' : step === 'choose' ? `equation-form-${selected}` : 'equation-description'
  const toTop = () => content?.closest('.dialog-body')?.scrollTo?.(0, 0)

  onMount(() => void focusOn('equation-description'))
  $effect(() => {
    const now = shown
    untrack(() => onshown(now))
  })

  /** Asks, with the focus going back to `field` unless forms arrive. */
  async function ask(request: EquationRequest, field: string, accept: (forms: ShownForm[], by: AnsweredBy) => void) {
    if (waiting) return
    const id = ++question
    waiting = true
    failure = null
    askedFrom = field
    void focusOn('equation-cancel')
    const result = await askEquation((r) => EquationService.Ask(r), request, () => id === question)
    if (id !== question) return
    waiting = false
    if (result.kind !== 'failed') onaccepted()
    if (result.kind === 'forms') {
      accept(result.forms, result.by)
      shown = true
      await focusOn(stepField())
      toTop()
      return
    }
    if (result.kind === 'not-found') {
      failure = { lead: `${name} could not write this equation:`, text: result.message }
    } else {
      const text = equationMessage(result.code, provider)
      if (text) failure = { text }
    }
    await focusOn(field)
    scrollToFailure()
    if (id !== question || result.kind !== 'failed') return
    if (!['refused', 'no_key', 'keychain_read'].includes(result.code)) return
    if (!(await onrefused()) || id !== question) return
    failure = { text: equationMessage('key_changed', provider) }
    await tick()
    scrollToFailure()
  }
  const scrollToFailure = () => document.getElementById('equation-failure')?.scrollIntoView?.({ block: 'nearest' })

  function showEquation(field: string) {
    if (description.trim() === '') return
    const next: Asked = { description, context: useParagraph ? paragraph : '', inline: inline || undefined }
    void ask(firstRequest(next), field, (forms, by) => {
      asked = next
      change = ''
      selected = 0
      offered = forms.length > 1 ? { forms, by } : null
      versions = forms.length > 1 ? [] : [firstVersion(forms[0], by)]
    })
  }

  // A label passes on no click from inside a tab stop.
  function pickForm(i: number) {
    const radio = document.getElementById(`equation-form-${i}`)
    radio?.click()
    radio?.focus({ preventScroll: true })
  }

  function useForm() {
    if (waiting || !offered) return
    failure = null
    versions = [firstVersion(offered.forms[selected], offered.by)]
    void focusOn(stepField())
    toTop()
  }

  const canUpdate = $derived(!waiting && change.trim() !== '' && current !== undefined && current.latex !== null)

  function update() {
    if (!canUpdate || !current) return
    const previous = current
    const correction = change
    void ask(updateRequest(previous, asked, correction), 'equation-change', ([form], by) => {
      versions = [...versions, correctedVersion(previous, form, correction, by)]
      change = ''
    })
  }

  function edit(text: string) {
    if (current) versions = [...versions.slice(0, -1), editedVersion(current, text, inline)]
  }

  function back() {
    failure = null
    const from = step
    if (current) {
      // The correction that made it, to be reworded.
      if (change.trim() === '') change = putBack = current.corrections.at(-1) ?? ''
      versions = versions.slice(0, -1)
      // It was about this form's equation, and may not fit another's.
      if (versions.length === 0 && change === putBack) change = ''
    } else offered = null
    // Within a step the button keeps the focus, for going back again.
    if (step !== from) void focusOn(stepField())
    toTop()
  }

  function insert() {
    const result = current && equationResult(current, asked)
    if (result && !waiting) oninsert(result)
  }

  function stopAsking() {
    question++
    if (!waiting) return
    waiting = false
    void EquationService.Cancel()
  }

  function cancel() {
    if (waiting) {
      stopAsking()
      void focusOn(askedFrom)
    } else if (shown) discarding = true
    else oncancel()
  }

  // The parent can close the window itself.
  onDestroy(stopAsking)

  function onReturn(e: KeyboardEvent, action: () => void) {
    // WebKit ends a composition before the Return that ended it, and only the
    // key code still tells.
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return
    e.preventDefault()
    // A Return still held from the step before does nothing here.
    if (!e.repeat) action()
  }

  /** Keeps a drawing within its width, as the preview does (Preview.svelte). */
  const fitted = (_html: string) => (node: HTMLElement) => {
    fitDisplayMath(node)
    if (document.fonts?.status === 'loading') void document.fonts.ready.then(() => fitDisplayMath(node))
    // jsdom has none.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => fitDisplayMath(node))
    observer.observe(node)
    return () => observer.disconnect()
  }

  /** Grows a box with its text, up to the stylesheet's limit. */
  const grown = (_text: string) => (node: HTMLTextAreaElement) => {
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`
  }
</script>

{#snippet growingBox(id: string, text: string, set: (text: string) => void, submit: () => void, hint = '')}
  <textarea
    {id}
    rows="1"
    value={text}
    disabled={waiting}
    aria-describedby={[hint, failure ? 'equation-failure' : ''].filter(Boolean).join(' ') || undefined}
    oninput={(e) => {
      failure = null
      set(e.currentTarget.value)
    }}
    onkeydown={(e) => onReturn(e, submit)}
    {@attach grown(text)}
  ></textarea>
{/snippet}

{#snippet failed()}
  {#if failure}
    <div id="equation-failure" class="field-error" role="alert">
      {#if failure.lead}<p>{failure.lead}</p>{/if}
      <p>{failure.text}</p>
    </div>
  {/if}
{/snippet}

{#snippet quoted()}
  {#if useParagraph}
    <details class="equation-context">
      <summary>Context: preceding paragraph</summary>
      <p>{paragraph}</p>
    </details>
  {/if}
{/snippet}

{#snippet backButton()}
  <button type="button" class="link-button ai-link" disabled={waiting} onclick={back}>Back</button>
{/snippet}

<Dialog open label="Insert Equation" title="Insert Equation" class="equation-builder" onclose={cancel}>
  <div class="equation-step" bind:this={content}>
    <p class="equation-status" role="status">{status}</p>

    {#if current}
      <!-- The html is KaTeX's own, from lib/equationCheck.ts. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (a tall equation scrolls, and Safari does not focus a scroller by itself) -->
      <div
        class="equation-drawing"
        class:stale={current.latex === null}
        role="group"
        aria-label="Equation"
        tabindex="0"
        {@attach fitted(current.html)}
      >{@html current.html}</div>
      {#if current.latex === null}<p class="equation-undrawn">{UNDRAWN}</p>{/if}

      <div class="equation-notes" class:edited={isEdited(current)}>
        {#if isEdited(current)}<p class="dialog-hint">Before your edits</p>{/if}
        <p>{current.form.summary}</p>
        {#if current.form.changed}<p>{current.form.changed}</p>{/if}
        {#if current.form.symbols.length}
          <ul class="equation-symbols">
            {#each current.form.symbols as s, i (i)}
              <li>
                {#if s.html === null}<span>{s.symbol}</span>{:else}<span class="equation-symbol">{@html s.html}</span>{/if}
                {s.meaning}
              </li>
            {/each}
          </ul>
        {/if}
      </div>

      <div class="equation-field">
        <label for="equation-change">What should change?</label>
        <div class="equation-ask">
          {@render growingBox('equation-change', change, (text) => (change = text), update)}
          <button type="button" disabled={!canUpdate} onclick={update}>{waiting ? asking : 'Update'}</button>
        </div>
        {@render failed()}
        {@render backButton()}
      </div>
      {@render quoted()}

      <div class="equation-field">
        <span class="equation-label" aria-hidden="true">LaTeX</span>
        <LatexBox
          bind:value={() => current?.text ?? '', edit}
          marks={current.marks}
          disabled={waiting}
          onedit={() => (failure = null)}
        />
      </div>
      <p class="dialog-hint">
        When you insert it, Halmos records this {recordName ? `in ${recordName}` : 'beside the document once it is saved'}
      </p>
    {:else if offered}
      <p class="equation-asked">{asked.description}</p>
      <fieldset class="equation-forms" disabled={waiting}>
        <legend>{CHOOSE}</legend>
        {#each offered.forms as form, i (i)}
          <label class="equation-form" class:selected={selected === i}>
            <input
              type="radio"
              name="equation-form"
              id={`equation-form-${i}`}
              checked={selected === i}
              aria-labelledby={`equation-form-summary-${i}`}
              aria-describedby={`equation-form-drawing-${i}`}
              onchange={() => (selected = i)}
              onkeydown={(e) => onReturn(e, useForm)}
            />
            <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events (the tab stop is for scrolling, as in the last step; the radio is the key's way to choose) -->
            <span
              class="equation-drawing"
              role="group"
              aria-label="Equation"
              tabindex="0"
              onclick={() => pickForm(i)}
              {@attach fitted(form.html)}
            >
              <span id={`equation-form-drawing-${i}`}>{@html form.html}</span>
            </span>
            <span id={`equation-form-summary-${i}`} class="equation-form-summary">{form.summary}</span>
          </label>
        {/each}
      </fieldset>
      <div class="equation-field">
        <label for="equation-redescribe">Or describe it differently</label>
        <div class="equation-ask">
          {@render growingBox('equation-redescribe', description, (text) => (description = text), () => showEquation('equation-redescribe'))}
          <button
            type="button"
            disabled={waiting || description.trim() === ''}
            onclick={() => showEquation('equation-redescribe')}
          >{waiting ? asking : 'Show Equation'}</button>
        </div>
        {@render failed()}
        {@render backButton()}
      </div>
      {@render quoted()}
    {:else}
      <div class="equation-field">
        <label for="equation-description">Describe the equation</label>
        {@render growingBox(
          'equation-description',
          description,
          (text) => (description = text),
          () => showEquation('equation-description'),
          'equation-hint',
        )}
        <p id="equation-hint" class="dialog-hint">Name it, say what problem it solves, or spell out the terms.</p>
        {@render failed()}
      </div>
      <label class="equation-paragraph">
        <input type="checkbox" bind:checked={useParagraph} disabled={waiting || paragraph === ''} />
        Use the preceding paragraph
      </label>
      {@render quoted()}
      <p class="dialog-hint">Your description is sent to {name}.</p>
    {/if}
  </div>

  {#snippet footer()}
    {#if problem}<p class="equation-problem" role="alert">{problem}</p>{/if}
    <!-- It has the focus while waiting, where a held Return would press it. -->
    <button
      type="button"
      id="equation-cancel"
      onkeydown={(e) => {
        if (e.repeat) e.preventDefault()
      }}
      onclick={cancel}
    >Cancel</button>
    {#if step === 'check'}
      <button type="button" class="primary" disabled={waiting || current?.latex === null} onclick={insert}>Insert</button>
    {:else if step === 'choose'}
      <button type="button" class="primary" disabled={waiting} onclick={useForm}>Use This Form</button>
    {:else}
      <button
        type="button"
        class="primary"
        disabled={waiting || description.trim() === ''}
        onclick={() => showEquation('equation-description')}
      >{waiting ? asking : 'Show Equation'}</button>
    {/if}
  {/snippet}
</Dialog>

<Dialog
  open={discarding}
  label="Discard equation"
  title="Discard the equation?"
  role="alertdialog"
  onclose={() => (discarding = false)}
>
  {#snippet children()}{/snippet}
  {#snippet footer()}
    <button type="button" class="dialog-alt" onclick={oncancel}>Discard</button>
    <button type="button" class="primary" onclick={() => (discarding = false)}>Keep Editing</button>
  {/snippet}
</Dialog>
