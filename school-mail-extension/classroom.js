// Desk · Classroom reader (content script on classroom.google.com)
//
// Runs whenever a Classroom page is open, in a normal tab or in the
// extension's hidden frame. On the To-do pages ("Assigned" and "Missing") it
// reads the visible list (title, class, date, link) and hands it to the
// background worker, which posts it to the desk server on localhost.
// It only reads the page; it never clicks anything except, in the extension's
// own hidden frame, the section headers that start collapsed.

(() => {
  const SECTION = /^(No due date|This week|Next week|Later|Last week|Earlier)\s+(\d+)$/i;
  const hiddenRun = window.top !== window || location.hash === '#desk-sync';
  let lastKey = '';
  let lastSent = '';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (n) => !!(n && n.offsetParent !== null);

  function route() {
    const m = location.pathname.match(/^\/u\/(\d+)\/a\/(not-turned-in|missing)\//);
    return m ? { index: +m[1], kind: m[2] === 'missing' ? 'missing' : 'assigned' } : null;
  }

  function sectionButtons() {
    return [...document.querySelectorAll('button[aria-expanded][aria-label]')]
      .filter((b) => SECTION.test(b.getAttribute('aria-label').trim()) && visible(b));
  }

  // The section's box is the highest ancestor that holds this one header only.
  function sectionBox(btn) {
    let box = btn;
    while (box.parentElement && box.parentElement !== document.body) {
      const heads = [...box.parentElement.querySelectorAll('button[aria-expanded][aria-label]')]
        .filter((b) => SECTION.test(b.getAttribute('aria-label').trim()));
      if (heads.length > 1) break;
      box = box.parentElement;
    }
    return box;
  }

  function account() {
    const a = document.querySelector('[aria-label^="Google Account:"]');
    const m = a && a.getAttribute('aria-label').match(/[\w.+-]+@[\w.-]+/);
    return m ? m[0] : '';
  }

  function scrape() {
    const items = [];
    for (const btn of sectionButtons()) {
      const section = btn.getAttribute('aria-label').trim().match(SECTION)[1];
      for (const a of sectionBox(btn).querySelectorAll('a[href*="/details"]')) {
        const ps = [...a.querySelectorAll('p')].map((p) => p.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
        if (ps.length < 2) continue;
        items.push({
          title: ps[0],
          course: ps[1],
          when: ps.slice(2).join(' | '),
          section,
          link: new URL(a.getAttribute('href'), location.origin).href.split(/[?#]/)[0],
        });
      }
    }
    return items;
  }

  async function run() {
    const r = route();
    if (!r) return;
    // Wait for the list to render (it loads after the page shell).
    for (let i = 0; i < 40 && !sectionButtons().length; i++) await sleep(500);
    if (!sectionButtons().length) return;
    if (hiddenRun) {
      // In our own hidden frame, open dated sections that start collapsed.
      for (const b of sectionButtons()) {
        const [, name, n] = b.getAttribute('aria-label').trim().match(SECTION);
        if (b.getAttribute('aria-expanded') === 'false' && +n > 0 && !/no due date/i.test(name)) b.click();
      }
      await sleep(1500);
    } else {
      await sleep(800);
    }
    const items = scrape();
    const payload = { type: 'desk-classroom', kind: r.kind, index: r.index, account: account(), items, hidden: hiddenRun };
    const key = JSON.stringify([r.kind, items]);
    if (key === lastSent && !hiddenRun) return; // nothing changed since the last report
    lastSent = key;
    try { await chrome.runtime.sendMessage(payload); } catch { /* extension reloading */ }
  }

  // Classroom is a single-page app: watch for moves onto the To-do pages.
  function tick() {
    const key = location.pathname;
    if (key !== lastKey) { lastKey = key; run(); }
  }
  tick();
  setInterval(tick, 1500);
})();
