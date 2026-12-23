'use strict';

// Agent page-side module (T/BRW): reads and acts on ONE tab on behalf of Thuon.
// Injected on demand by agent.js; never auto-injected into pages.
// It is deliberately dumb: it has no policy. The allow list, pause switch and
// logging live in the background (agent.js); this file only snapshots and acts.
(function () {
  if (window.__thuonAgent) return; // idempotent: one instance per page
  window.__thuonAgent = { version: 1 };

  const MAX_TEXT = 20000;
  const MAX_ELEMENTS = 400;
  const INTERACTIVE = [
    'a[href]', 'button', 'input', 'textarea', 'select', 'summary',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="checkbox"]',
    '[role="radio"]', '[role="combobox"]', '[role="menuitem"]',
    '[contenteditable="true"]', '[onclick]'
  ].join(',');

  const refs = new Map();

  function visible(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  }

  function labelFor(el) {
    const id = el.getAttribute('id');
    const explicit = el.getAttribute('aria-label') ||
      (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) ||
      el.closest('label')?.textContent || el.getAttribute('placeholder') ||
      el.getAttribute('title') || '';
    return String(explicit).replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  // A number that passes the card check digit is treated as a card, whatever its field is called.
  function looksLikeCard(value) {
    const digits = String(value || '').replace(/[ -]/g, '');
    if (!/^\d{13,19}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      const d = Number(digits[digits.length - 1 - i]) * (i % 2 ? 2 : 1);
      sum += d > 9 ? d - 9 : d;
    }
    return sum % 10 === 0;
  }

  const SECRET = /pass(word|code|wd)|pwd|otp|2fa|two.?factor|card.?(number|num|no)\b|cc.?(num|exp|csc|cvc)|cvc|cvv|csc|expir|secur\w*.?code|social.?security|iban|account.?number|routing.?number|secret|(^|[^a-z])(pin|ssn)([^a-z]|$)/i;

  function isSensitive(el) {
    const type = String(el.getAttribute('type') || '').toLowerCase();
    const auto = String(el.getAttribute('autocomplete') || '').toLowerCase();
    return type === 'password' || auto.includes('one-time-code') ||
      auto.includes('cc-') || looksLikeCard(el.value) || [labelFor(el), el.getAttribute('name'), el.id, el.getAttribute('placeholder')]
      .some((s) => SECRET.test(s || ''));
  }

  // Also true of a container holding such a field.
  const holdsSecret = (el) => isSensitive(el) || Array.from(el.querySelectorAll('input, textarea, select')).some(isSensitive);

  // Login / 2FA / CAPTCHA walls are the owner's job, not the agent's.
  function handoffReason() {
    if (document.querySelector('input[type="password"]')) return 'a password field is on the page';
    if (document.querySelector('input[autocomplete*="one-time-code"]')) return 'a one-time code field is on the page';
    const text = (document.body?.innerText || '').toLowerCase();
    if (/verify (that )?it.?s you|two.factor|captcha|are you a robot/.test(text)) {
      return 'the page asks for a human verification';
    }
    for (const frame of document.querySelectorAll('iframe')) {
      if (/recaptcha|hcaptcha|turnstile|arkoselabs/i.test(frame.src || '')) return 'a CAPTCHA is embedded';
    }
    return '';
  }

  function snapshot() {
    refs.clear();
    document.querySelectorAll('[data-thuon-ref]').forEach(el => el.removeAttribute('data-thuon-ref'));
    const elements = [];
    let n = 0;
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (elements.length >= MAX_ELEMENTS) break;
      if (!visible(el)) continue;
      const ref = `e${++n}`;
      refs.set(ref, el);
      el.setAttribute('data-thuon-ref', ref);
      const tag = el.tagName.toLowerCase();
      const type = String(el.getAttribute('type') || '').toLowerCase();
      elements.push({
        ref, tag, type,
        name: el.getAttribute('name') || '',
        label: labelFor(el),
        role: el.getAttribute('role') || '',
        value: isSensitive(el) ? '***' : String(el.value ?? '').slice(0, 200),
        sensitive: isSensitive(el),
        disabled: Boolean(el.disabled)
      });
    }
    const full = document.body?.innerText || '';
    return {
      url: location.href,
      title: document.title,
      text: full.slice(0, MAX_TEXT),
      text_truncated: full.length > MAX_TEXT,
      elements,
      handoff: handoffReason()
    };
  }

  function nativeFill(el, value) {
    if (el.isContentEditable) {
      el.focus();
      getSelection().selectAllChildren(el);
      // Editors listen for the input events a real edit raises; set the text only if refused.
      if (!document.execCommand('insertText', false, value)) {
        el.textContent = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
      throw new Error('not a text field');
    }
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype :
      el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function act(ref, action, value = '') {
    const el = refs.get(String(ref)) ||
      document.querySelector(`[data-thuon-ref="${CSS.escape(String(ref))}"]`);
    if (!el) return { ok: false, error: `unknown ref ${ref}: take a new snapshot` };
    // The page may have replaced the node since the snapshot; a click on it would do nothing.
    if (!el.isConnected) return { ok: false, error: `${ref} is gone: take a new snapshot` };
    if (el.disabled) return { ok: false, error: `${ref} is disabled` };
    if (isSensitive(el) && ['fill', 'type', 'select'].includes(action)) {
      return { ok: false, handoff: true, error: 'refusing to type credentials - the owner must do it' };
    }
    const reason = handoffReason();
    if (reason && action !== 'scroll' && action !== 'read') {
      return { ok: false, handoff: true, error: `hand off to the owner: ${reason}` };
    }
    switch (action) {
      case 'click': {
        el.scrollIntoView({ block: 'center' });
        el.click();
        return { ok: true, action, ref };
      }
      case 'fill':
      case 'type': {
        el.focus();
        nativeFill(el, String(value));
        return { ok: true, action, ref };
      }
      case 'select': {
        nativeFill(el, String(value));
        return { ok: true, action, ref, value: el.value };
      }
      case 'key': {
        el.focus();
        const key = String(value || 'Enter');
        for (const type of ['keydown', 'keyup']) {
          el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }));
        }
        return { ok: true, action, ref, key };
      }
      case 'scroll': {
        (el === document.body ? window : el).scrollBy(0, Number(value) || 600);
        return { ok: true, action, ref };
      }
      case 'read': {
        if (holdsSecret(el)) return { ok: false, handoff: true, error: 'refusing to read credentials' };
        return { ok: true, action, ref, text: String(el.innerText || el.value || '').slice(0, 4000) };
      }
      default:
        return { ok: false, error: `unknown action ${action}` };
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.channel !== 'thuon-agent') return false;
    try {
      // The owner approved a site, not whatever the tab has moved on to since.
      if (msg.op !== 'ping' && msg.origin !== location.origin) sendResponse({ ok: false, error: 'the tab has moved to another site' });
      else if (msg.op === 'ping') sendResponse({ ok: true, version: 1 });
      else if (msg.op === 'snapshot') sendResponse({ ok: true, snapshot: snapshot() });
      else if (msg.op === 'act') sendResponse(act(msg.ref, msg.action, msg.value));
      else sendResponse({ ok: false, error: `unknown op ${msg.op}` });
    } catch (err) {
      sendResponse({ ok: false, error: String(err && err.message || err) });
    }
    return true;
  });
})();
