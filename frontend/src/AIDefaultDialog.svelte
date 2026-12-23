<script lang="ts">
  import Dialog from './Dialog.svelte'
  import { insertNames } from './lib/aiKey'

  interface Props {
    /** The builders that have AI help: 'chart', 'table'. */
    builders: string[]
    onalways: () => void
    /** Also what Esc means. */
    ononce: () => void
  }

  const { builders, onalways, ononce }: Props = $props()

  const title = 'Use AI mode by default?'
</script>

<Dialog open label={title} {title} onclose={ononce}>
  <p>{insertNames(builders)} can open in AI mode from now on.</p>
  <p class="dialog-hint">
    You can switch AI mode on or off in {builders.length > 1 ? 'either' : 'the'} window at any time.
  </p>
  {#snippet footer()}
    <button type="button" class="dialog-alt" onclick={ononce}>Just This Time</button>
    <button type="button" class="primary" onclick={onalways}>Always Use AI Mode</button>
  {/snippet}
</Dialog>
