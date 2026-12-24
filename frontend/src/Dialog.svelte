<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    open: boolean
    /** Accessible name. Kept even when `title` is shown, so the dialog is
        found and announced the same way either way. */
    label: string
    /** Visible title, the first thing in the body. Optional: New document
        and the builders draw their own headings. */
    title?: string
    /** One optional button at the right of the title. */
    titleAction?: Snippet
    /** The dialog asks to close; the parent owns `open` and decides. */
    onclose: () => void
    /** Extra classes, for a call site that needs its own sizing. */
    class?: string
    /** Overrides the element's implicit `dialog` role; `alertdialog` for a
        destructive confirm, which screen readers announce differently. */
    role?: string
    /** False opens it with show(): the page behind stays usable, as File →
        Publish… needs while the author fixes what its checks found. */
    modal?: boolean
    children: Snippet
    footer?: Snippet
  }

  const { open, label, title, titleAction, onclose, class: extra = '', role, modal = true, children, footer }: Props = $props()

  let el: HTMLDialogElement | undefined = $state()

  // True while the component is closing the element itself. `open` cannot
  // carry this: ChartBuilder passes a constant `true`, so it never catches up
  // and every self-initiated close would echo back through onNativeClose as
  // though the user had pressed Esc.
  let selfClosing = false

  // jsdom 30 implements <dialog> as an element but leaves showModal and close
  // undefined, so calling one throws and takes out every test that mounts a
  // dialog. Reflecting the `open` attribute is what jsdom does support, and is
  // enough for the component to render there. Same shape, and the same
  // reasoning, as Preview.svelte's `typeof ResizeObserver === 'undefined'`
  // guard: load-bearing for tests, not defensive.
  //
  // What is lost under the fallback is real: the focus trap, Esc, inertness
  // and top-layer rendering are browser behaviours, so they are manual checks
  // rather than assertions.
  $effect(() => {
    const d = el
    if (!d) return
    if (open) {
      const opener = modal ? d.showModal : d.show
      if (typeof opener === 'function') {
        if (!d.open) opener.call(d)
      } else {
        d.setAttribute('open', '')
      }
      focusDefaultButton(d)
    } else if (typeof d.close === 'function') {
      if (d.open) {
        selfClosing = true
        d.close()
      }
    } else {
      d.removeAttribute('open')
    }
  })

  // showModal() focuses the first focusable descendant in tree order when
  // nothing has autofocus. The footer here reads left-to-right as "Don't
  // Save, Cancel, Save" so the primary sits last visually — meaning the
  // browser's default would land focus on the *non*-primary first button
  // (e.g. "Don't Save" on the confirm dialog), and one Space or Return would
  // fire it. The design's promise is that Return runs the default action, so
  // focus has to be moved onto .primary explicitly once the dialog is open.
  // Lives here, not at the call site, so every future dialog inherits it —
  // an `autofocus` attribute on one button only fixes that one dialog.
  function focusDefaultButton(d: HTMLDialogElement) {
    // Only meaningful once the dialog is actually showing; also guards the
    // jsdom fallback path above, where showModal is absent and there is no
    // real focus containment to move into anyway.
    if (typeof (modal ? d.showModal : d.show) !== 'function') return
    const primary = d.querySelector<HTMLButtonElement>('.modal-buttons .primary')
    primary?.focus()
  }

  // Unmounting removes the element from the top layer, but skips the focus
  // restoration close() performs — ChartBuilder is unmounted rather than
  // closed, so without this the caret does not return to the editor.
  $effect(() => () => {
    const d = el
    if (d && typeof d.close === 'function' && d.open) {
      selfClosing = true
      d.close()
    }
  })

  // Esc fires `cancel`. Prevented, so the element does not close behind the
  // parent's back and leave `open` describing something untrue.
  function onCancel(event: Event) {
    event.preventDefault()
    onclose()
  }

  // The element closed without the prop asking. Tell the parent so `open` can
  // catch up. Guarded against our own close() calls above via selfClosing,
  // not `open`: ChartBuilder passes a constant `open={true}` that never
  // transitions, so `open` alone can't tell a self-initiated close from an
  // external one — every teardown-triggered close would otherwise echo back
  // through here as though the user had pressed Esc.
  // A dialog opened with show() gets no `cancel` on Esc, so Esc pressed
  // inside it is handled here.
  function onKeydown(event: KeyboardEvent) {
    if (modal || event.key !== 'Escape') return
    event.preventDefault()
    onclose()
  }

  function onNativeClose() {
    if (selfClosing) {
      selfClosing = false
      return
    }
    if (open) onclose()
  }
</script>

<dialog
  bind:this={el}
  class={extra || undefined}
  aria-label={label}
  role={role}
  oncancel={onCancel}
  onclose={onNativeClose}
  onkeydown={onKeydown}
>
  <div class="dialog-body">
    {#if titleAction}
      <div class="dialog-head">
        {#if title}<h2 class="dialog-title">{title}</h2>{/if}
        {@render titleAction()}
      </div>
    {:else if title}
      <h2 class="dialog-title">{title}</h2>
    {/if}
    {@render children()}
  </div>
  {#if footer}
    <div class="modal-buttons">{@render footer()}</div>
  {/if}
</dialog>
