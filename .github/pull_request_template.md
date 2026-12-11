### UI layout gate (UI changes only)

Rules and rationale: [docs/design/layout-rules.md](../docs/design/layout-rules.md). Skip this section when the change has no UI.

- [ ] Checked at a 280px pane width: no horizontal scroll, titles stay readable
- [ ] Line 1 holds the title; personas, roles and counts sit on line 2
- [ ] Collapsed rows are at most two lines, with no repeated parent name and no permanent wrapper or empty-state row
- [ ] Each concern opens from its own trigger; 2 to 4 options use one segmented row
- [ ] A section title and its toolbar share one row
- [ ] Structural lines use `border-divider`; metadata is unboxed text joined by ` · `
- [ ] Menus with more than five items are grouped Lifecycle, Workspace, Visibility, Destructive
- [ ] Times, durations and counts use `tabular-nums`; selection and state use the existing indicator and state roles
