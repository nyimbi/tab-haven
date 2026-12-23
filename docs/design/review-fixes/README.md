# Fixing the ten review findings

## Spec

**Goal.** No command loses a page, web pages cannot widen what the agent may do, and agent control works.

**Substrate.** A review of the whole codebase at `1a14508`. Thuon serves on `http://127.0.0.1:5111` and its pages use `snapshot`, `act`, `list_sites` and `set_paused`.

**Behaviour and acceptance.**

1. Route fragments (`#/x`, `#!x`, `#inbox/ID`) and `?ref=` are part of a page's identity. Plain anchors are still ignored for duplicates. An archive entry is replaced only by one with the exact same address. Stored keys are recomputed on update.
2. The agent obeys a web page only if its origin is a trusted Thuon origin (default port 5111 on 127.0.0.1 and localhost, editable on the Agent page) and only for `status`, `snapshot`, `act`, `list_sites` and pausing. Allowing, revoking, reading the log, unpausing and changing the trusted origins need an extension page.
3. An agent call gets the agent's answer.
4. The Agent page acts on the web tab used most recently.
5. Code blocks keep their indentation and blank lines inside lists and quotes.
6. Snooze keeps the address of a loading tab, its pinned state and its group.
7. A private and a normal tab are never duplicates of each other.
8. Fill and type work on rich text editors; other non-form elements are refused.
9. An allowed site must be a bare origin and is rendered as text.
10. The privacy policy and README describe agent control.

**Non-goals.** Porting features from the copy in the Thuon repository; removing the agent from the store package.

### Review log

1. First round: exact archive identity alone would leave Close duplicates and search merging two mail threads, so the key rule changed too.
2. Second round: changing the key orphans stored notes, so the rekey step was added. Unpause moved to extension pages, or the agent's own host could undo the kill switch.

## Plan

| Tranche | Files | Tests |
|---------|-------|-------|
| 1 data safety (1, 6, 7) | `shared.js`, `features.js`, `menus.js`, `core.js` | `tests/suite.js`, `tests/core.js`, `tests/e2e.py` |
| 2 Markdown (5) | `page-markdown.js` | `tests/e2e.py` article fixture |
| 3 agent (2, 3, 4, 8, 9) | `agent.js`, `agent-ui.js`, `agent.html`, `agent-content.js`, `background.js` | `tests/agent.js`, `tests/e2e.py` |
| 4 disclosure (10) | `PRIVACY.md`, `README.md` | docs QA |

- Identity: a fragment is a route when it starts with `!` or contains `/`. `ref` leaves `TRACKING_PARAMS`; `ref_src` stays.
- Markdown: code blocks become placeholders during conversion and are restored last, each line taking its placeholder's indent or quote prefix. In a table cell the code is inlined.
- Agent: `self.AGENT_CALL(msg, sender)` called from the one background listener (the Thuon copy already does this). The caller is classified by `sender.url`.

Rollback: one commit per tranche. The rekey is safe to repeat.

### Review log: the plan

1. First round: `permissions.request` must run before any await, so the Agent page computes the target origin on refresh, not on click.
2. Second round: `parseBackup` must keep the new snooze fields, or a backup drops them.

## Second review: twenty further findings

A review of the whole extension after picture saving landed. All twenty are fixed.

| Area | Change |
|---|---|
| Agent control | `read` refuses secret fields and their containers; card, PIN and similar fields are recognised by name, label, placeholder and the card check digit; the page compares its origin before acting; `status` shows web pages no title unless the site is allowed, and ignores their `tabId`; strangers are not logged; log writes are queued; only loopback origins can be trusted |
| Saved pictures | Type from an allowed list, confirmed by first bytes; every SVG cleaned whatever its case; fetched without cookies; public pages cannot name private hosts |
| Address identity | Only empty, `#top` and text-highlight fragments are ignored; `rekey` merges colliding notes in one transaction |
| Data safety | Side panel keeps drafts; manual snapshots have their own quota; import keeps existing notes and files overdue snoozes; snoozed tabs never wake into a private window |
| Groups | Unnamed groups are restored; "Group by website" leaves existing groups alone |
| Robustness | Badge updates are one pass per burst; first-seen writes are queued; nested lists survive Markdown; loading tabs appear in lists and exports |

Known limits: a public page can still point a picture at a public address that redirects to a private one (the request carries no cookies and a private response is discarded), and a host name that resolves to a private address is not detected.

Verification: new cases in `tests/core.js`, `tests/agent.js` and `check_review_fixes` in `tests/e2e.py`. The browser check was run against the previous commit and failed there.
