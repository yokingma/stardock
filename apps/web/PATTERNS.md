# Patterns

- Long-running GitHub category mutations keep their confirmation dialog open, expose a polite live progress message with a spinner, set `aria-busy`, and disable confirmation and cancellation until the request settles. Agent suggestion application follows the same rule. Batch resume and cleanup preparation also show an in-panel status while work runs outside a confirmation dialog.
- Management receipts remain visible in the category panel after the confirmation dialog closes, including conflicts and results that still need remote verification.

- Store deployable brand images in `public/brand`; use the primary logo consistently in the workbench header, favicon and project README, with empty alternative text when the adjacent heading already names the app.

- Category retirement keeps migration dependencies separate from the latest source membership snapshot. Incomplete coverage blocks deletion while known decisions remain executable. Newly observed members invalidate only the affected deletion authorization.

- Manual GitHub synchronization and README refresh open a confirmation dialog before network work begins. Explain each action's scope, local effects and data preservation; keep automatic first-use synchronization behavior separate.

- Sync detail cards use a compact stage header, one-line status chip and tabular metric row. Stretch adjacent desktop stages to a shared height while letting stacked narrow-screen cards follow their content. Put conditional stage guidance in a focusable hover tooltip, outside the card's content flow. Preserve independent counts, progress semantics and retry ownership.

- Category management uses three independently scrolling columns on wide layouts for category selection, editing and batch tools. Keep both tool panels mounted and display one at a time so switching tools preserves in-progress selections. Place the tools below the editor on narrower layouts and provide a shortcut in the page header. Lay out cleanup candidates beside task previews when the tools column has room.

- Render the batch plan's sanitized native receipt summaries alongside action results; the backend omits account and remote node IDs from ordinary workbench reads.
- Batch empty-category cleanup is a separate saved plan beside merge tasks. Candidate counts identify the last complete snapshot and latest sync attempt; users can adjust a draft selection before the one explicit confirmation. Render every selected List result, retain skipped/failed items for same-authorization resume, and refresh the shared workbench cache after execution.
- Saved batch tasks use the ordinary scoped batch-plan endpoints. Show complete task details before confirmation, submit only unconfirmed action IDs, and resume already authorized work without a second approval. Keep private/notes opt-in explicit per current task and reuse the backend session and serialized execution queue.
- Automatic synchronization is a first-use action: bootstrap must have neither a complete cache timestamp nor any synchronization receipt or worker error. Reloading, running tasks, failures and interruptions never trigger a new snapshot; the explicit sync action owns refresh and retry.

- Keep AI material status independent from synchronization details. Render its count in the top action area and expose scope and behavior in a click/keyboard Popover; remove the repetitive status card from collection navigation.

- Collection and management category navigation share `NAVIGATION_ITEM_CLASS` and the `navigation-item` selection stripe. Management uses 52px minimum rows for its title and count/visibility metadata, with 12px sidebar padding and matching heading/row text insets. Long names grow vertically; secondary actions keep independent sizing.

- Project rows use one native selection button spanning their content and padding, labelled by the repository title and privacy/archive badges, and described by supporting project information. Keep its children as non-interactive phrasing content and cleanup checkboxes as sibling controls. Distinguish hover, press, focus and persistent selection without shifting the row; keep the focus outline inset so the scrolling pane does not clip it.

- The outer workspace grid owns navigation; a persistent shadcn Resizable group owns collection/detail widths. Desktop constraints belong to the panel library (420px/320px); mobile uses the same mounted panels with resizing disabled and one panel visible. Save pixel widths only after user interaction, tolerate blocked localStorage, and never persist automatic viewport clamps. Double-click restores the original viewport-based default.
- Derive saved pixel width from the new layout callback and the group's available width, excluding the separator; imperative panel refs can still hold the previous size during that callback. Normalize floating-point noise to hundredths of a pixel before checking the minimum. Observe group resizing to reapply the user's preferred pixel width after viewport clamps or hidden management views.
- Compact mode explicitly allocates 100% to its visible panel and 0% to the hidden one whenever details open or close. Disabling dragging and hiding a panel alone does not redistribute the library's flex sizing; never save this temporary compact layout as a desktop preference.

- README rendering uses react-markdown with remark-gfm, then rehype-raw followed by rehype-sanitize. Never inject raw HTML strings. Keep the library URL filter before resolving relative links; repository files and images resolve against the repository root at HEAD because cached material does not record its original README path. Site-relative paths stay on GitHub; fragment links open the repository on GitHub. Load rendering only on the README tab; contain wide code and tables within the detail pane.
- Category management groups creation and the outlined return button on the left, with the title and count aligned right. Preserve this source and keyboard order, allow the title to wrap below in narrow layouts, and label return with the preserved collection/detail view. Closing management retains filters, selection, scroll position and editor drafts.
- Scrollbar translucency belongs in the thumb color token (25% foreground in normal mode), not container opacity. Keep the track transparent, avoid scrollbar-color transitions, use solid foreground for increased contrast, and leave forced-colors rendering to the browser.

- Validate required bootstrap progress fields at the HTTP boundary before publishing data to React. Reject mismatched backend responses with a restart instruction rather than inventing progress defaults or allowing nested field access to clear the page.

- Keep a compact sync status strip in native details/summary with an explicit directional cue, current-stage counts and latest complete snapshot time. Separate snapshot and README sections, with retry notices inside their owning stage; keep generic request/export errors outside both. Only show README counts and known-total processed percentage (including failures) after the current snapshot completes. Never infer membership completion from a finished Lists page. AI material status stays independent in the top action area. Interrupted bootstrap waits for an explicit restart; stable live status text avoids announcing every page count and updates never move focus.

- Project README refresh uses the same session-protected materials endpoint as default refresh, requesting only the selected repository ID. Keep button labels visible and announce the accepted result with polite status feedback rather than announcing every loading transition.

- Keep draft search criteria separate from applied filters. Encode category scope as one choice in the form and translate it into mutually exclusive API parameters. Label previous results after a failed request and keep cleanup actions tied to current results only.
- Offer batch cleanup through an explicit mode scoped to the current page. Move focus to the results heading after page changes and keep the list scroll position independent of the detail pane.
- Keep project detail sections mounted when switching between overview, README, personal materials and suggestions so edits survive section changes. When desktop category management is open, its category list replaces the collection sidebar.

- Use shadcn/ui components for interactive controls and shared feedback surfaces. Date filters use Calendar in Popover with a date-only draft value. Confirmation flows use controlled Dialog state and restore focus to visible triggers or panes. Keep disclosure contents mounted to preserve drafts.

- Keep the global sidebar for collection navigation and the management entry. Category management has a category list and editor, and narrow containers disclose the list on demand.
- Keep library and management views mounted while toggling their visibility, preserving search inputs, project notes and per-category drafts. Move focus into the active view and restore it to the opener or visible workspace when returning.

- Style scrollable containers with standard `scrollbar-width: thin` and separate thumb/track color variables. Keep the track transparent and use a translucent foreground for a visible thumb; native overlay behavior and library-owned hidden scrollbars remain intact.

- Development serves the frontend at `127.0.0.1:5173` and proxies `/api` to the loopback API port. Rewrite only an Origin matching the incoming development Host; leave foreign origins and session headers untouched so backend guards still reject them.

- Suggestion application errors belong inside the active modal as an alert; keep review drafts and selection after a request failure, and clear the prior request error before a fresh preview or retry.
- Validate destructive control contrast in hovered as well as default states; retain semantic foreground colors and use a light enough surface tint for readable text.

- `ManagementPanel` and the project membership editor use shared `Button`, `Input`, and `Textarea` controls with semantic design tokens. Keep GitHub List descriptions and locally saved classification rules in separate forms, and use the shared confirmation preview as the only path to a remote mutation.
- Project details and `PersonalEditor` use shared surfaces, text and focus tokens. README renders through the sanitized Markdown component and scrolls with the named detail pane. Show summary provenance and privacy markers in the overview.
- `PersonalEditor` owns the note and tag draft and preserves it during resource refresh. Key the detail view by repository ID.
- Search uses shadcn Radix Select for pickers, with visible labels, keyboard navigation, themed popup options and explicit submission. While a picker is open, keep its body portal interactive and the application root inert. Restore focus to its trigger when it closes. Container queries adapt the filter grid to the collection column. Repository names and match excerpts wrap, while list descriptions use up to two lines.
- Reusable controls live in `src/components/ui`; style them with Tailwind utilities mapped to the semantic CSS custom properties in `styles.css`. Keep shared inputs, selects and textareas at least 16px, and use theme tokens for foregrounds, surfaces, borders, accents and focus indicators.
- Keep the workbench shell at `100dvh` with no maximum inline width. Navigation, results and details scroll independently below the header. At 1024px and above, use a flexible collection between bounded navigation and detail tracks. In narrower windows, selecting a project opens details in place and the return control restores focus to the selected project. Keep hidden panes mounted to preserve drafts and list position.
- Apply shared navigation-row utilities only to collection/category filters. Align their borderless 12px text inset with section headings, allow labels to wrap, and keep rows at least 36px (44px for coarse pointers). Draw the selected stripe absolutely so selection never moves text; retain aria-pressed and render the stripe as a system-color border in forced-colors mode. Keep management and disclosure controls independent of row styles.
- Place category membership editing in a collapsed disclosure inside the detail overview.
- Category navigation selects the existing search contract; advanced filters and category editors use shadcn Collapsible disclosures, initially collapsed. Retain explicit form submission and preserve all filter values while collapsed.
- Browser fullscreen only starts from an explicit user click. Fullscreen the document element so dialogs remain in its subtree; derive the button state from `fullscreenchange`, including browser-initiated exits. Surface rejected requests and disable the control when fullscreen is unavailable.
- Render shadcn Dialog portals into `document.body`, inside the fullscreen document element and outside panes that can become hidden. Controlled state closes after successful requests; errors remain inside the modal. Focus Cancel on open and restore the opener or a visible pane on close. Outside pointer interaction does not dismiss a confirmation; Escape and Cancel do.
- `useModalBackground` shares ownership of the root inert state across library overlays, restoring its original value after the last closes. Radix handles focus containment, dialog semantics and scroll locking.
- Use shared Checkbox/Label fields for selection with controlled boolean state. Enlarge the associated label on touch layouts; avoid a checkbox pseudo-element intercepting clicks.
- Lazy-load Calendar when its Popover first opens. Store date drafts as `yyyy-MM-dd` strings using local calendar fields and apply them on form submission.
- Agent suggestions preserve each reason, source version and private or personal-material marker. A classification marked for judgment stays in review and cannot enter the apply selection; receipts remain visible per item, and non-applied items stay selected for review.
- Cleanup selection is limited to visible search results. Both direct selection and Agent cleanup suggestions share repository identity, archive/update information and local-data retention copy; keep request errors inside the active modal and preserve non-applied receipts for a fresh preview.
- Agent summaries and suggestions use the shared core contracts; pending suggestions render as semantic lists and never apply changes on display.
- Fetch effects abort superseded requests; editable project notes retain their draft during data refresh.
- Development API proxy follows the registered loopback backend origin when no explicit port is configured; empty or malformed HTTP responses surface actionable errors instead of JSON parser exceptions.
- No untrusted HTML injection: README passes through an allowlist sanitizer before React rendering, and excerpts render as text.
- System fonts, warm flat surfaces, thin dividers and responsive columns keep the data workflow compact.
# Patterns

- Saved batch task panels use `useTaskExecution` for confirmation, busy state, activity messaging, error recovery and completion callbacks. Task-specific panels provide only their request and result update adapter.
- Debounce keyword input before applying local searches, and apply an empty query after the input is cleared so the collection returns to the unfiltered keyword state.
