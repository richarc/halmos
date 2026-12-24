<script lang="ts">
  interface Props {
    /** A key is stored: the button toggles AI mode. Without one it offers to
        enable it. */
    hasKey: boolean
    on: boolean
    onclick: () => void
  }

  const { hasKey, on, onclick }: Props = $props()
</script>

<button type="button" aria-pressed={hasKey ? on : undefined} {onclick}>
  {hasKey ? 'AI Mode' : 'Enable AI Mode…'}
</button>
