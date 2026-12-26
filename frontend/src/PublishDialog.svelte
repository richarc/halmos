<script lang="ts">
  // File → Publish…: what the article page will say (Details), what would
  // look wrong or be refused (Checks), and the portal's answer. App builds
  // `prepared` and sends; this dialog never changes the document.
  import { untrack } from 'svelte'
  import { Browser } from '@wailsio/runtime'
  import { PortalService } from '../bindings/hermes'
  import type { PortalError, PublishResult, PublishTarget, TopicChoices } from '../bindings/hermes/models'
  import Dialog from './Dialog.svelte'
  import TopicPicker from './TopicPicker.svelte'
  import { LICENCES, type LicenceId } from './lib/articleDetails'
  import type { Check } from './lib/articleChecks'
  import { blockedReason, withChosenLicence, type Prepared } from './lib/publishFlow'
  import { publishMessage } from './lib/publishMessages'

  interface Props {
    open: boolean
    /** Rebuilt by App when the text changes; null while the first build runs. */
    prepared: Prepared | null
    /** Set when building the article failed: said instead of the details. */
    prepareError?: string
    target: PublishTarget
    /** Keep the document's contents list; remembered between publishes. */
    contents: boolean
    oncontents: (keep: boolean) => void
    /** `licence` is the picker's choice; null when the document sets it.
        `changeNote` is '' for a new article. */
    onpublish: (licence: LicenceId | null, asNewArticle: boolean, changeNote: string, topics: string[]) => Promise<PublishResult>
    onjump: (line: number) => void
    /** The Mac's sign-in has ended: nothing can be sent until it connects. */
    onconnect: () => void
    onclose: () => void
  }

  const { open, prepared, prepareError = '', target, contents, oncontents, onpublish, onjump, onconnect, onclose }: Props = $props()

  let chosen = $state<LicenceId | null>(null)
  let phase = $state<'details' | 'sending' | 'done'>('details')
  let error = $state<PortalError | null>(null)
  let result = $state<PublishResult | null>(null)
  let conflictDate = $state('')
  let noticeURL = $state('')
  let copied = $state(false)
  let changeNote = $state('')
  /** The site's topics and the article's own; null while they load. */
  let choices = $state.raw<TopicChoices | null>(null)
  let topics = $state.raw<string[]>([])

  // Each opening starts fresh, with the licence the last version used
  // selected; a first publish selects nothing.
  let wasOpen = false
  $effect(() => {
    const o = open
    untrack(() => {
      if (o && !wasOpen) {
        const known = LICENCES.find((l) => l.id === target.licence)
        chosen = known ? known.id : null
        phase = 'details'
        error = null
        result = null
        conflictDate = ''
        noticeURL = ''
        copied = false
        changeNote = ''
        void loadTopics()
      } else if (!o && wasOpen) {
        topicsAsked++
      }
      wasOpen = o
    })
  })

  // Read each time the dialog opens: another Mac may have published since.
  // Counted, so an answer for an earlier opening is dropped.
  let topicsAsked = 0
  async function loadTopics() {
    const n = ++topicsAsked
    choices = null
    topics = []
    const id = target.kind === 'version' || target.kind === 'copy' ? target.articleID : ''
    let c: TopicChoices
    try {
      c = await PortalService.PublishTopics(id)
    } catch {
      c = { groups: [], suggestURL: '', current: [], error: { status: 0, code: 'network' } }
    }
    if (n !== topicsAsked) return
    if (c.error && publishMessage(c.error).offer === 'connect') {
      onconnect()
      return
    }
    choices = c
    topics = c.current ?? []
  }

  const details = $derived(prepared ? withChosenLicence(prepared.details, chosen) : null)
  const reason = $derived(blockedReason(prepared, chosen))
  const blocked = $derived(reason !== '')
  const message = $derived(error && !prepareError ? publishMessage(error) : null)
  // The picker says itself that a licence is needed.
  const detailErrors = $derived(
    details?.errors.filter((e) => details.licenceFromDocument || e.field !== 'licence') ?? [],
  )
  const errorChecks = $derived(prepared?.checks.filter((c) => c.level === 'error') ?? [])
  const warningGroups = $derived.by(() => {
    const groups = new Map<string, Check[]>()
    for (const c of prepared?.checks ?? []) {
      if (c.level !== 'warning') continue
      groups.set(c.kind, [...(groups.get(c.kind) ?? []), c])
    }
    return [...groups.entries()]
  })
  const licenceInfo = $derived(LICENCES.find((l) => l.id === details?.licence))
  const newVersion = $derived(target.kind === 'version' || target.kind === 'copy')
  // A version sent without topics has none, so none is sent until the
  // article's own are known. A new article has nothing to lose.
  const topicsReason = $derived(
    !newVersion || (choices && !choices.error)
      ? ''
      : choices
        ? 'Load the topics to publish a new version.'
        : 'Loading the topics…',
  )
  const versionBlocked = $derived(blocked || topicsReason !== '')
  const firstPublish = $derived(target.kind === 'new' || target.kind === 'unknown')

  const GROUP_NAMES: Record<string, string> = {
    citation: 'Citations that do not resolve',
    bibliography: 'Bibliography',
    missing_image: 'Missing images',
    remote_image: 'Remote images',
    diagram: 'Charts and diagrams that do not draw',
    maths: 'Maths that does not typeset',
    crossref: 'Cross-references with no target',
    duplicate_label: 'Labels used twice',
  }

  function requestClose() {
    if (phase !== 'sending') onclose()
  }

  async function send(asNewArticle: boolean) {
    if ((asNewArticle ? blocked : versionBlocked) || !details?.licence) return
    const licence = details.licenceFromDocument ? null : chosen
    phase = 'sending'
    error = null
    conflictDate = ''
    noticeURL = ''
    let r: PublishResult
    try {
      r = await onpublish(licence, asNewArticle, asNewArticle ? '' : changeNote, topics)
    } catch {
      r = { id: '', url: '', versionURL: '', status: '', publishedAt: '', updatedAt: '', version: 0, removed: 0, error: { status: 0, code: 'network' } }
    }
    if (r.error) {
      phase = 'details'
      error = r.error
      void readArticle(r.error, ++answer)
      return
    }
    result = r
    phase = 'done'
  }

  // A conflict names when the other version was published; a takedown links
  // its notice. Both come from the article's state.
  // Counts answers, so a late read is dropped once another answer came.
  let answer = 0
  async function readArticle(err: PortalError, n: number) {
    if (err.code !== 'version_conflict' && err.code !== 'taken_down') return
    const st = await PortalService.Article(target.articleID).catch(() => null)
    if (!st || st.error || n !== answer || phase !== 'details') return
    if (err.code === 'taken_down') {
      noticeURL = st.takedown?.noticeURL ?? ''
      return
    }
    const v = st.versions?.find((x) => x.version === (err.version ?? st.version))
    if (v?.publishedAt) {
      const d = new Date(v.publishedAt)
      if (!Number.isNaN(d.getTime())) conflictDate = d.toLocaleDateString(undefined, { dateStyle: 'long' })
    }
  }

  function suggestTopic() {
    if (choices?.suggestURL) void PortalService.OpenPortalURL(choices.suggestURL)
  }

  function offerPortal() {
    if (error?.actionURL) void PortalService.OpenPortalURL(error.actionURL)
  }

  // The address comes from the portal; only a web page is opened.
  function openArticle() {
    if (result?.url.startsWith('https://')) void Browser.OpenURL(result.url)
  }

  async function copyLink() {
    if (!result) return
    await navigator.clipboard?.writeText(result.url)
    copied = true
  }

  const conflictText = $derived(
    error?.code === 'version_conflict'
      ? `Version ${error.version ?? target.version} was published from another Mac${conflictDate ? ` on ${conflictDate}` : ''}.`
      : '',
  )
</script>

<!-- Not modal: the author fixes what the checks found in the editor beside
     it, and the dialog rebuilds. -->
<Dialog {open} modal={false} label="Publish" title="Publish" onclose={requestClose} class="publish-dialog">
  {#if phase === 'done' && result}
    <p class="publish-result">{result.version > 1 ? `Published version ${result.version}` : 'Published'}</p>
    <p class="publish-address">{result.url}</p>
    {#if result.removed > 0}
      <p>
        Halmos Pub left out {result.removed} part{result.removed === 1 ? '' : 's'} of the document that its pages do not
        allow, so the page differs from the preview.
      </p>
    {/if}
  {:else}
    {#if target.kind === 'copy'}
      <p class="publish-note">
        This document is a copy of {target.originalPath}, which is published. Publish it as a new version of that article,
        or as a new article?
      </p>
    {:else if target.kind === 'unknown'}
      <p class="publish-note">
        This document's article is not on this account. Most likely the Mac is connected to a different account, or the
        document came from someone else.
      </p>
    {/if}

    {#if prepareError}
      <p class="publish-message" role="alert">{prepareError}</p>
    {:else if prepared === null || details === null}
      <p class="dialog-hint">Preparing the article…</p>
    {:else}
      <h3 class="publish-heading">Details</h3>
      <dl class="publish-details">
        <dt>Title</dt>
        <dd>
          {details.title ?? '—'}
          {#if details.hasDate}<span class="dialog-hint">The page shows the publish date, not the document's date.</span>{/if}
          {@render source('title', details.lines.title)}
        </dd>
        <dt>Authors</dt>
        <dd>
          {#each details.authors as a, i (i)}
            <div>
              {a.name}{#if a.orcid}<span class="publish-orcid">{' '}· ORCID {a.orcid}</span>{/if}
              {#if a.affiliation}<span class="publish-muted">{' '}· {a.affiliation} (Not shown on Halmos Pub yet)</span>{/if}
            </div>
          {:else}
            —
          {/each}
          {@render source('author', details.lines.author)}
        </dd>
        {#if details.abstract}
          <dt>Abstract</dt>
          <dd class="publish-abstract">{details.abstract}{@render source('abstract', details.lines.abstract)}</dd>
        {/if}
        {#if details.keywords.length > 0}
          <dt>Keywords</dt>
          <dd>{details.keywords.join(', ')}{@render source('keywords', details.lines.keywords)}</dd>
        {/if}
        <!-- No groups and no error: a portal that has no topics. -->
        {#if !choices || choices.error || (choices.groups ?? []).length > 0}
          <dt>Topics</dt>
          <dd>
            {#if !choices}
              <span class="dialog-hint">Loading the topics…</span>
            {:else if choices.error}
              <span role="alert">
                {newVersion
                  ? 'The topics could not be loaded. A new version sent without them would lose the ones the article has.'
                  : 'The topics could not be loaded. You can publish without them and add them in a later version.'}
              </span>
              <button class="link-button publish-source publish-action" onclick={() => void loadTopics()}>Try Again</button>
            {:else}
              <TopicPicker
                groups={choices.groups ?? []}
                chosen={topics}
                disabled={phase === 'sending'}
                onchange={(t) => (topics = t)}
                onsuggest={choices.suggestURL ? suggestTopic : undefined}
              />
            {/if}
          </dd>
        {/if}
        <dt>Licence</dt>
        <dd>
          {#if details.licenceFromDocument}
            {licenceInfo?.name ?? '—'}
            <span class="dialog-hint">Set in the document</span>
            {@render source('licence', details.lines.licence)}
          {:else}
            {#if chosen === null}<span class="dialog-hint">Choose a licence.</span>{/if}
            <div class="publish-licences" role="radiogroup" aria-label="Licence">
              {#each LICENCES as l (l.id)}
                <label class="publish-licence">
                  <input type="radio" name="publish-licence" value={l.id} checked={chosen === l.id} onchange={() => (chosen = l.id)} />
                  <span><strong>{l.name}</strong>: {l.summary}</span>
                  {#if l.url}
                    <button
                      class="link-button"
                      aria-label={`${l.name} licence page`}
                      onclick={() => void Browser.OpenURL(l.url!)}>Licence</button
                    >
                  {/if}
                </label>
              {/each}
            </div>
          {/if}
        </dd>
        <dt>Language</dt>
        <dd>{details.lang}{@render source('lang', details.lines.lang)}</dd>
        {#if prepared.hasContents}
          <dt>Contents</dt>
          <dd>
            <label class="publish-contents">
              <input
                type="checkbox"
                checked={contents}
                disabled={phase === 'sending'}
                onchange={(e) => oncontents(e.currentTarget.checked)}
              />
              Include the contents list
            </label>
            <span class="dialog-hint">The article page shows an outline of its own beside the text.</span>
          </dd>
        {/if}
      </dl>

      {#if newVersion}
        <label class="publish-change-note">
          What changed (optional)
          <!-- 500 is the contract's limit for change_note. -->
          <textarea rows="2" maxlength="500" bind:value={changeNote} disabled={phase === 'sending'}></textarea>
          <span class="dialog-hint">Readers see this in the article's list of versions.</span>
        </label>
      {/if}

      {#if firstPublish}
        <p class="dialog-hint">
          After publishing, Halmos adds a halmos-article line to the frontmatter and saves the document, so publishing
          again adds a version to the same article. Keep that line.
        </p>
      {/if}

      <h3 class="publish-heading">Checks</h3>
      {#if detailErrors.length > 0 || errorChecks.length > 0}
        <ul class="unknown-list publish-checks">
          {#each detailErrors as e, i (i)}
            <li class="publish-error">{@render entry(e.message, e.line)}</li>
          {/each}
          {#each errorChecks as c, i (i)}
            <li class="publish-error">{@render entry(c.label, c.line)}</li>
          {/each}
        </ul>
      {/if}
      {#if warningGroups.length === 0}
        {#if detailErrors.length === 0 && errorChecks.length === 0}<p class="dialog-hint">Nothing to fix</p>{/if}
      {:else}
        {#each warningGroups as [kind, items] (kind)}
          <details class="publish-warnings">
            <summary>{GROUP_NAMES[kind] ?? kind} ({items.length})</summary>
            <ul class="unknown-list">
              {#each items as c, i (i)}
                <li>{@render entry(c.label, c.line)}</li>
              {/each}
            </ul>
          </details>
        {/each}
      {/if}
    {/if}

    {#if message}
      <p class="publish-message" role="alert">{conflictText || message.text}</p>
    {/if}
  {/if}

  {#snippet footer()}
    {#if phase === 'details' && versionBlocked && !prepareError && message?.offer !== 'notice'}
      <p class="publish-blocked" role="status">{reason || topicsReason}</p>
    {/if}
    {#if phase === 'sending'}
      <button class="primary" disabled>Publishing…</button>
    {:else if phase === 'done'}
      <button class="dialog-alt" onclick={() => void copyLink()}>{copied ? 'Copied' : 'Copy Link'}</button>
      <button onclick={openArticle}>Open in Browser</button>
      <button class="primary" onclick={onclose}>Close</button>
    {:else if prepareError}
      <button class="primary" onclick={onclose}>Close</button>
    {:else if message?.offer === 'notice'}
      <!-- A taken-down article cannot gain versions: no Publish to offer. -->
      {#if noticeURL}
        <button class="dialog-alt" onclick={() => void PortalService.OpenPortalURL(noticeURL)}>View the Notice</button>
      {/if}
      <button class="primary" onclick={onclose}>Close</button>
    {:else if message?.offer === 'conflict'}
      <button onclick={onclose}>Cancel</button>
      <button class="primary" disabled={versionBlocked} onclick={() => void send(false)}>Publish as Version {target.version + 1}</button>
    {:else if message?.offer === 'new_article'}
      <button onclick={onclose}>Cancel</button>
      <button class="primary" disabled={blocked} onclick={() => void send(true)}>Publish as a New Article</button>
    {:else}
      {#if message?.offer === 'handle'}
        <button class="dialog-alt" onclick={offerPortal}>Choose a Handle</button>
      {:else if message?.offer === 'terms'}
        <button class="dialog-alt" onclick={offerPortal}>Read the Terms</button>
      {:else if message?.offer === 'suspended'}
        <button class="dialog-alt" onclick={offerPortal}>Learn More</button>
      {/if}
      <button onclick={onclose}>Cancel</button>
      {#if target.kind === 'copy'}
        <button disabled={blocked} onclick={() => void send(true)}>Publish as a New Article</button>
        <button class="primary" disabled={versionBlocked} onclick={() => void send(false)}
          >Publish as a New Version of '{prepared?.details.title ?? 'the article'}'</button
        >
      {:else if target.kind === 'unknown'}
        <button class="primary" disabled={blocked} onclick={() => void send(true)}>Publish as a New Article</button>
      {:else if target.kind === 'version'}
        <button class="primary" disabled={versionBlocked} onclick={() => void send(false)}>Publish Version {target.version + 1}</button>
      {:else}
        <button class="primary" disabled={versionBlocked} onclick={() => void send(false)}>Publish</button>
      {/if}
    {/if}
  {/snippet}
</Dialog>

{#snippet source(key: string, line: number | undefined)}
  {#if line !== undefined}
    <button class="link-button publish-source" onclick={() => onjump(line)}>{key}: · line {line}</button>
  {/if}
{/snippet}

{#snippet entry(label: string, line: number | undefined)}
  {#if line !== undefined}
    <button class="unknown-entry" onclick={() => onjump(line)}>
      <span class="unknown-key">{label}</span>
      <span class="unknown-line">Line {line}</span>
    </button>
  {:else}
    <span class="unknown-key">{label}</span>
  {/if}
{/snippet}
