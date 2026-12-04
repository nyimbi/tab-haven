'use strict';

// Topic grouping with Chrome's built-in model (Prompt API). Runs in the dashboard:
// the API is not offered to workers, and a model download needs a click.
(function () {
  const TH = window.TH;
  const UI = window.UI;
  const $ = (id) => document.getElementById(id);
  const OPTIONS = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
  const UNAVAILABLE = "Chrome's built-in model is not available here. It needs a recent desktop Chrome, about 22 GB of free disk, and a capable GPU or 16 GB of RAM.";
  let view = null;
  let done = null;
  let running = null;
  let proposal = [];
  let created = [];

  const status = (text) => { $('topic-status').textContent = text; };

  function candidates() {
    const v = view();
    const chosen = v.selected.size ? v.tabs.filter((t) => v.selected.has(t.id)) : v.tabs.filter((t) => t.groupId === -1);
    return chosen.filter((t) => !t.pinned && !t.incognito && TH.isArchivable(t.url));
  }

  function render() {
    const titles = new Map(view().tabs.map((t) => [t.id, t.title || t.url]));
    $('topic-list').innerHTML = proposal.map((g, i) =>
      '<li><input type="checkbox" data-topic="' + i + '" checked aria-label="Include"><div class="item-text"><strong>' + UI.esc(g.name) + '</strong> (' + g.tabIds.length + ')' +
      '<div class="muted">' + g.tabIds.map((id) => UI.esc(titles.get(id) || 'closed tab')).join(' · ') + '</div></div></li>').join('');
    $('topic-apply').hidden = proposal.length === 0;
  }

  async function ask(signal, tabs) {
    const session = await window.LanguageModel.create({
      ...OPTIONS, signal,
      monitor: (m) => m.addEventListener('downloadprogress', (e) => status('Chrome is downloading its model: ' + Math.round(e.loaded * 100) + '%'))
    });
    try {
      const batches = TH.topicBatches(tabs);
      const found = [];
      for (const [i, batch] of batches.entries()) {
        status('Thinking: part ' + (i + 1) + ' of ' + batches.length + '…');
        // A fresh copy per batch keeps earlier tabs out of the context window.
        const part = session.clone ? await session.clone({ signal }) : session;
        try {
          const reply = await part.prompt(TH.topicPrompt(batch, Array.from(new Set(found.map((g) => g.name)))), { responseConstraint: TH.TOPIC_SCHEMA, signal });
          found.push(...TH.parseTopicReply(reply, batch));
        } finally {
          if (part !== session && part.destroy) part.destroy();
        }
      }
      return TH.mergeTopicGroups(found);
    } finally {
      if (session.destroy) session.destroy();
    }
  }

  async function suggest() {
    if (running) return;
    if (!window.LanguageModel) return status(UNAVAILABLE);
    const tabs = candidates();
    if (tabs.length < 2) return status('Select at least two tabs, or leave some ungrouped.');
    running = new AbortController();
    $('topic-stop').hidden = false;
    $('topic-undo').hidden = true;
    proposal = [];
    render();
    try {
      if ((await window.LanguageModel.availability(OPTIONS)) === 'unavailable') return status(UNAVAILABLE);
      status('Starting the model…');
      proposal = await ask(running.signal, tabs);
      render();
      status(proposal.length ? proposal.length + ' group(s) suggested from ' + tabs.length + ' tabs.' : 'No groups suggested for these ' + tabs.length + ' tabs.');
    } catch (e) {
      status(running.signal.aborted ? 'Stopped.' : 'The model failed: ' + e.message);
    } finally {
      running = null;
      $('topic-stop').hidden = true;
    }
  }

  async function apply() {
    const groups = Array.from($('topic-list').querySelectorAll('[data-topic]:checked'), (el) => proposal[Number(el.dataset.topic)]);
    if (groups.length === 0) return;
    const r = await UI.send({ type: 'groupExplicit', groups });
    created = r.tabIds || [];
    proposal = [];
    render();
    $('topic-undo').hidden = created.length === 0;
    status(r.error || 'Grouped ' + created.length + ' tabs. A group needs two tabs in the same window.');
    await done();
  }

  window.TopicUI = {
    init(getView, refresh) {
      view = getView;
      done = refresh;
      $('topic-suggest').addEventListener('click', suggest);
      $('topic-stop').addEventListener('click', () => { if (running) running.abort(); });
      $('topic-apply').addEventListener('click', apply);
      $('topic-undo').addEventListener('click', async () => {
        await UI.send({ type: 'ungroupTabs', tabIds: created });
        $('topic-undo').hidden = true;
        status('Ungrouped.');
        await done();
      });
    }
  };
})();
