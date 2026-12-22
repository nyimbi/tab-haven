# Subgroups

## Spec

**Goal.** Organise tabs on two levels, such as Work with API and Docs inside it.

**Substrate.** Chrome's tab groups are flat, and no extension API nests them or hides a group's label. A second level can only be simulated: separate groups that Tab Haven keeps together and collapses together.

**Behaviour.**

- A subgroup is a group named `Parent / Child`. The name is the whole record, so it survives restarts and needs no storage.
- Tab menu and dashboard: New subgroup from the chosen tabs. The parent is their current group, and they must share one.
- A subgroup takes the parent's color and sits directly after the parent and its other subgroups.
- Collapsing the parent collapses its subgroups; expanding it expands them. Their labels stay visible.
- Renaming or recoloring the parent does the same to its subgroups.
- Moving the parent to the start or end, sorting groups and merging keep a family together.
- Dissolving the parent leaves the subgroups as ordinary groups with the same names.

**Non-goals.** A third level; hiding subgroup labels; nesting by drag and drop.

## Plan

1. `core.js`: `family(groups, parentId)` and naming rules, pure, with unit tests.
2. `menus.js`, `group-ui.js`: the New subgroup command.
3. `background.js`: follow parent collapse, rename and recolor through `tabGroups.onUpdated`; keep families adjacent when groups are placed or merged.
4. Browser tests for every behaviour above, then README.

## Review log

1. Kept state in the group name over a stored table: Chrome gives groups new ids after a restart.
2. A supplied description of another extension says it hides subgroups on collapse. The API offers no way to hide a label, so that is a non-goal here.
3. Build: Chrome reports a rename on each keystroke, so subgroups are renamed once typing pauses. A rename or recolor is skipped when two parents share a name. The dashboard and tab menu ask for the name in a small window.
