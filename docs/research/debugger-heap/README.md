# Per-tab memory through chrome.debugger

Sources are quoted in `sources/chrome-debugger-excerpts.md`, retrieved 2026-12-05.

## Findings

- `debugger` is listed among the permissions that cannot be optional (permissions API page).
- `Runtime` is one of the CDP domains `chrome.debugger` exposes (debugger API page).
- `Runtime.getHeapUsage` appears in the protocol, but Chrome for Testing (Playwright build 1255) rejects it over `chrome.debugger`: "not allowed for untrusted clients".
- `Performance.getMetrics` works there and reports `JSHeapUsedSize` and `JSHeapTotalSize`. `Performance` is an exposed domain.
- The protocol describes `getHeapUsage` as per V8 isolate. We infer the Performance heap metrics are shared the same way between tabs in one renderer; not measured.

## Decisions

- Read `JSHeapUsedSize` from `Performance.getMetrics`.
- Ship without `debugger`. `tools/memory-permission.js on` adds it to the manifest, and a second in-app switch (off by default) enables measurement.
- Measure only on request, for selected tabs. Attach, read, detach.

## Rejected

- `optional_permissions` with a runtime request: Chrome does not allow it for `debugger`.
- Required `debugger` permission for everyone: adds a broad install warning for a feature most users will not enable.
- A separate build directory: an unpacked extension's ID follows its path, so settings would not carry over.
- `chrome.processes`: not available on stable Chrome.
