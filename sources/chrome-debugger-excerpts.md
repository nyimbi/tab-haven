# Excerpts: Chrome debugger permission and protocol

Retrieved 2026-12-05. Quoted text only; link markup removed and spacing normalised.

## Permissions API

<https://developer.chrome.com/docs/extensions/reference/api/permissions>

> Most Chrome extension permissions can be specified as optional, with the following exceptions.

The exceptions listed are `"debugger"`, `"declarativeNetRequest"`, `"devtools"`, `"geolocation"`, `"mdns"`, `"proxy"`, `"tts"` and `"ttsEngine"`.

## Debugger API

<https://developer.chrome.com/docs/extensions/reference/api/debugger>

> You must declare the "debugger" permission in your extension's manifest to use this API.

> For security reasons, the browser.debugger API does not provide access to all Chrome DevTools Protocol Domains. The available domains are: Accessibility, Audits, CacheStorage, Console, CSS, Database, Debugger, DOM, DOMDebugger, DOMSnapshot, Emulation, Fetch, IO, Input, Inspector, Log, Network, Overlay, Page, Performance, Runtime, Storage, Target, Tracing, WebAudio, and WebAuthn.

## DevTools protocol, `Runtime.getHeapUsage`

<https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/json/js_protocol.json>

> Returns the JavaScript heap usage. It is the total usage of the corresponding isolate not scoped to a particular Runtime.

The command is marked `"experimental": true`.

## Attribution

Chrome documentation is published by Google under CC BY 4.0. The DevTools protocol definitions come from ChromeDevTools/devtools-protocol under the BSD 3-Clause license.
