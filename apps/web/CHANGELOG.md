# Changelog

## Unreleased

- Rename the visible workbench heading and document title to StarDock.

- Centralize saved-task execution interaction for batch classification and empty-category cleanup, including confirmation, busy state, progress messaging, error recovery and completion callbacks.

- Show accessible progress feedback and lock confirmation controls during GitHub mutations; keep completed management outcomes visible after the confirmation dialog closes.

- Archive project brand artwork under the web app's public assets and use the primary logo in the workbench header, favicon and README.

- Give category management three desktop columns for category selection, editing and batch tools. Switch between saved classification tasks and empty-category cleanup in the tools column. On narrow screens, jump to the tools below the editor from the page header.

- Support per-project category retirement with targeted member coverage, independent deletion checks, and change-only reauthorization.

- Add confirmation dialogs to manual GitHub synchronization and README material refresh, explaining the read scope, local effects and preserved data before starting.

- Redesign the expanded snapshot and README enrichment cards with compact metric rows, equal desktop heights, stage markers, status chips, focusable stage-guidance tooltips and restrained hover depth while preserving the existing progress states.

- Reorganize saved classification plans and empty-category cleanup into side-by-side expandable work areas, with selectable task lists, focused task details and responsive candidate/preview columns. Collapsed work areas return to compact headers, and long details scroll within the active area.

- Show saved native `gh api` receipt status and remote-verification messages in the saved classification task panel.
- Add a workbench batch empty-category cleanup panel with cached candidates, adjustable multi-List previews, one destructive confirmation, per-List outcomes and authorized resume.
- Add saved classification tasks to category management with full structure, membership and deletion previews, change-only confirmation, explicit sensitive-material scope, result summaries and continuation of persisted authorization.
- Reuse complete cached snapshots when opening or reloading the workbench. Automatically synchronize only the first empty visit; failed and interrupted attempts require manual retry.

- Replace the sync disclosure summary with a compact status strip, explicit current-stage counts and latest complete snapshot time. Separate snapshot and README details, localize retries and errors, and hide README percentages until the current snapshot completes. Keep restart actions explicit after interruption or failure.

- Move AI material status out of the collection sidebar into a compact top action. Open its explanatory details with a click or keyboard-accessible Popover.

- Group category creation and the labelled return button on the left of the management header, with its title and category count aligned right. Allow the title to wrap below in narrow windows.

- Compact the category-management sidebar to 52px two-line rows with smaller gaps and aligned heading/label insets. Share collection navigation hover, selection stripe and forced-colors styling while retaining counts and visibility information.

- Make each project row's content and padding a single selection button with whole-row hover, press and keyboard-focus feedback. Keep cleanup checkboxes independent of opening project details.

- Align collection and category labels with their section headings. Use stable text positions, compact 36px desktop rows, a selected accent stripe and a quieter management action; retain 44px touch targets and a forced-colors selection stripe.

- Lower default scrollbar thumb opacity from 55% to 25% for a subtle appearance while preserving high-contrast overrides.

- Add a keyboard-accessible shadcn Resizable boundary between collection and details. Enforce 420px/320px desktop minimums, remember the detail width locally, and restore defaults on double-click. Keep panels mounted across narrow layouts and category management.

- Render README as GitHub Markdown with tables, task lists, code blocks and sanitized HTML. Resolve relative repository links and images on GitHub, retain site-relative attachment paths, and load the renderer only when opening README.
- Move category-management return navigation to the upper left, separate it from creation, and label the destination to match the preserved collection/detail view.
- Use translucent scrollbar thumbs with transparent tracks; retain solid thumbs for increased contrast and native scrollbars in forced-colors mode.

- Reject bootstrap responses missing the current README progress or AI status fields before rendering; show an actionable backend restart error instead of a blank workbench when a new frontend reaches an older backend.

- Add an expandable snapshot/README status panel, manual interrupted-snapshot restart, default material refresh, latest complete snapshot time, and an independent default-scope AI work count. Refresh visible cached projects as README tasks settle.

- Add a project-detail README refresh action with session-protected requests and visible queued/error feedback; cached materials remain available during refresh.

- Resolve the development API proxy against the registered local backend and report empty gateway responses clearly.

- Make the desktop library easier to scan with compact project rows, visible applied filters and a dedicated batch cleanup mode. Keep unclassified and named categories mutually exclusive, distinguish prior results on search failure, and reset scroll and focus when paging.
- Keep category navigation, results and detail visible from 1024px. Put overview, README, personal materials and suggestions within direct reach in detail, and give category management one list and separate GitHub, local rule and delete controls.

- Standardize workbench controls on shadcn/ui: themed Calendar/Popover date selection, Radix Checkbox, Collapsible disclosures and Dialog confirmation flows; align feedback, badges and pagination with shared components.

- Move category management from sidebar forms into a dedicated main view with category selection and a spacious editor; the sidebar now exposes only navigation and a management entry.
- Preserve collection filters, selected project, note drafts and category editor drafts while switching views; retain preview-confirmed remote changes and separate local rule saves.

- Use thin native scrollbars with a transparent track across scrollable workbench surfaces, retaining the existing muted foreground for the thumb.

- Give the collection priority with a 15rem navigation rail and 26.25rem detail pane; keep navigation labels and management actions left-aligned at the utility layer.
- Clear both applied and unsubmitted search/filter drafts when using the clear action.
- Keep the application background inert while a filter picker is open, restoring keyboard access when it closes.
- Replace native filter pickers with the shadcn Radix Select component, retaining explicit form submission and empty-filter semantics.
- Move personal notes directly after the project overview and keep category editing and Agent suggestions in separate collapsed disclosures.

- Replace the long page with a full-viewport desktop workbench: independently scrollable category navigation, project list and wider details; compact windows open details in-place with a return control. Search filters start collapsed, and categories can be selected directly in navigation.
- Keep native confirmation dialogs in a shared document-body portal so responsive pane changes cannot hide an active modal; restore focus to the visible workspace when its trigger has been hidden.
- Add an explicit browser fullscreen toggle, track external fullscreen changes, and report denied or unsupported fullscreen requests without losing workspace state.

- Restore 16px base typography, widen desktop category management and project details, and enable columns only when there is enough room. Category management now starts collapsed so compact windows prioritize collection content.

- Added a loopback Vite development server with React Fast Refresh and an API proxy that retains backend origin and session guards; covered it with an HTTP integration regression.

- Show suggestion application request failures inside the active confirmation dialog, preserving drafts and selection for retry and clearing stale errors when a new preview opens.
- Reduced the destructive button hover tint to preserve text contrast over warm workbench surfaces.

- Migrated cleanup confirmation and per-repository results to shared controls and design tokens; cleanup suggestions now preview repository identity and retained local data, while request errors remain visible inside the confirmation.

- Migrated Agent suggestion review cards and editors to shared controls and Tailwind tokens, adding per-suggestion application previews and visible results while keeping pending-judgment classifications out of apply actions.
- Migrated GitHub List management and project membership previews to shared form controls and Tailwind design tokens, preserving separate local rule saves and explicit mutation confirmation.

- Migrated project details, summary provenance, README reading and personal note/tag forms to shared controls and theme utilities, preserving local draft and save behavior.

- Migrated keyword search, native filter controls, result rows, selection indicators and pagination to shared components and Tailwind tokens; filters adapt to the width of the collection column.
- Added the Tailwind CSS 4 and shadcn/ui component foundation, shared warm-neutral and teal design tokens, and the responsive workbench shell with consistent navigation, sync status, and global error styling.

- Show saved Agent summaries with source provenance and read-only pending suggestions, including their reasons and before/after states.

- Added the real local collection workbench, search/filter forms, project details and persistent notes/tags.

- Preserved visible skip-target focus and minimum readable form-control size during accessibility review.
- Added previewed GitHub category management, reviewable cleanup selection and per-operation receipts; suggestion edits can be restored or retried after a fresh preview.
- Tag suggestion input preserves text while typing, including separators between values.

- Consolidated remaining workbench styles into token-based base rules, removed migrated legacy selectors, and standardized shared form-control text at 16px.

- Debounced keyword searches and applied cleared search input automatically.
