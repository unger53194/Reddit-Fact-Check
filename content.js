// Content script: adds a fact-check button under each Reddit comment and tints the comment by verdict.
(() => {
  'use strict';
  if (window.__rfcLoaded) return;
  window.__rfcLoaded = true;

  const MIN_LEN = 25; // skip tiny comments like "lol"
  const AUTO_CAP = 40; // max automatic checks per page, to protect your API bill
  const COMMENT_SELECTOR = 'shreddit-comment, div.thing.comment';

  const VERDICTS = {
    factual: { cls: 'rfc-green', icon: '✓', label: 'Factual' },
    somewhat: { cls: 'rfc-yellow', icon: '~', label: 'Somewhat factual' },
    not_factual: { cls: 'rfc-red', icon: '✗', label: 'Not factual' },
    opinion: { cls: 'rfc-gray', icon: '•', label: 'Opinion / not checkable' }
  };
  const ALL_CLASSES = ['rfc-tint', 'rfc-green', 'rfc-yellow', 'rfc-red', 'rfc-gray'];

  let autoOn = false;
  let autoCount = 0;
  let autoPath = location.pathname;

  // ---------- reading the page ----------

  function getParts(el) {
    if (el.tagName === 'SHREDDIT-COMMENT') {
      const body = el.querySelector('[slot="comment"]');
      const id =
        el.getAttribute('thingid') ||
        (body && body.id ? body.id.replace(/-comment-rtjson-content$/, '') : '') ||
        el.getAttribute('permalink') ||
        el.id ||
        '';
      return { body, id };
    }
    return {
      body: el.querySelector(':scope > .entry .usertext-body .md'),
      id: el.getAttribute('data-fullname') || ''
    };
  }

  function textOf(body) {
    if (!body) return '';
    const clone = body.cloneNode(true);
    clone.querySelectorAll('.rfc-bar').forEach((n) => n.remove());
    clone.querySelectorAll('p, li, div, br, blockquote').forEach((n) => n.after(document.createTextNode('\n')));
    return clone.textContent.replace(/\n{3,}/g, '\n\n').trim();
  }

  function threadContext(el) {
    let title = '';
    let postText = '';
    const post = document.querySelector('shreddit-post');
    if (post) {
      title = post.getAttribute('post-title') || '';
      const tb = post.querySelector('[slot="text-body"]');
      postText = tb ? tb.textContent.trim() : '';
    } else {
      const t = document.querySelector('#siteTable .thing.link a.title');
      title = t ? t.textContent.trim() : '';
      const m = document.querySelector('#siteTable .thing.link .usertext-body .md');
      postText = m ? m.textContent.trim() : '';
    }
    if (!title) title = document.title;

    const sub = location.pathname.match(/^\/r\/([^/]+)/);
    const parentEl = el.parentElement && el.parentElement.closest(COMMENT_SELECTOR);
    const parent = parentEl ? textOf(getParts(parentEl).body) : '';

    return {
      subreddit: sub ? 'r/' + sub[1] : '',
      title: title.slice(0, 300),
      postText: postText.slice(0, 1500),
      parent: parent.slice(0, 800)
    };
  }

  // ---------- the post itself (only on a post's own page) ----------

  function getPost() {
    if (!/\/comments\//.test(location.pathname)) return null;
    const p = document.querySelector('shreddit-post');
    if (p) {
      const target = p.querySelector('[slot="title"]') || document.querySelector('h1[id^="post-title-"]');
      if (!target) return null;
      return { el: p, target, id: p.id || p.getAttribute('post-id') || location.pathname };
    }
    const h = document.querySelector('h1[id^="post-title-"]');
    if (h) return { el: h, target: h, id: h.id.replace('post-title-', '') || location.pathname };
    const t = document.querySelector('#siteTable .thing.link');
    if (t) {
      const target = t.querySelector(':scope > .entry > .top-matter');
      if (!target) return null;
      return { el: t, target, id: t.getAttribute('data-fullname') || location.pathname };
    }
    return null;
  }

  function postText(post) {
    const el = post.el;
    let title = '';
    let body = '';
    if (el.tagName === 'SHREDDIT-POST') {
      title = el.getAttribute('post-title') || textOf(post.target);
      body = textOf(el.querySelector('[slot="text-body"]'));
    } else if (el.matches && el.matches('.thing.link')) {
      title = textOf(el.querySelector('a.title'));
      body = textOf(el.querySelector('.expando .usertext-body .md'));
    } else {
      title = textOf(post.target);
    }
    title = title.trim();
    return (body ? title + '\n\n' + body : title).slice(0, 2500);
  }

  function postContext(el) {
    const sub = location.pathname.match(/^\/r\/([^/]+)/);
    let type = '';
    let domain = '';
    if (el.tagName === 'SHREDDIT-POST') {
      type = el.getAttribute('post-type') || '';
      domain = el.getAttribute('domain') || '';
    } else {
      domain = el.getAttribute('data-domain') || '';
    }
    return { subreddit: sub ? 'r/' + sub[1] : '', postType: type, domain };
  }

  // ---------- messaging ----------

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: 'Extension was reloaded. Refresh this page and try again.' });
          } else {
            resolve(resp || { ok: false, error: 'No response from the extension.' });
          }
        });
      } catch (e) {
        resolve({ ok: false, error: 'Extension was reloaded. Refresh this page and try again.' });
      }
    });
  }

  // ---------- UI ----------

  function applyResult(bar, body, result) {
    const v = VERDICTS[result.verdict] || VERDICTS.opinion;
    body.classList.remove(...ALL_CLASSES);
    body.classList.add('rfc-tint', v.cls);

    bar._state = 'done';
    const btn = bar.querySelector('.rfc-btn');
    btn.disabled = false;
    btn.className = 'rfc-btn ' + v.cls;
    btn.textContent = `${v.icon} ${v.label}`;
    btn.title = 'Click to show or hide the explanation';

    const d = bar.querySelector('.rfc-details');
    d.replaceChildren();
    const p = document.createElement('p');
    p.textContent = result.summary || '(no explanation)';
    d.appendChild(p);

    if (result.sources && result.sources.length) {
      const ul = document.createElement('ul');
      for (const s of result.sources) {
        if (!/^https?:\/\//i.test(s.url)) continue;
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = s.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = s.title || s.url;
        li.appendChild(a);
        ul.appendChild(li);
      }
      d.appendChild(ul);
    }

    const re = document.createElement('button');
    re.type = 'button';
    re.className = 'rfc-recheck';
    re.textContent = 'Re-check';
    re.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      bar._run(true);
    });
    d.appendChild(re);
  }

  function applyError(bar, body, message) {
    bar._state = 'error';
    body.classList.remove(...ALL_CLASSES);
    const btn = bar.querySelector('.rfc-btn');
    btn.disabled = false;
    btn.className = 'rfc-btn rfc-err';
    btn.textContent = '⚠ Error, click to retry';
    const d = bar.querySelector('.rfc-details');
    d.replaceChildren();
    const p = document.createElement('p');
    p.textContent = message;
    d.appendChild(p);
    d.hidden = false;
  }

  function attach(el, body, id, opts) {
    opts = opts || {};
    const getText = opts.getText || (() => textOf(body));
    const bar = document.createElement('div');
    bar.className = 'rfc-bar';
    bar._state = 'idle';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rfc-btn';
    btn.textContent = '🔍 ' + (opts.idleLabel || 'Fact-check');
    btn.title = opts.kind === 'post' ? 'Fact-check this post with Claude' : 'Fact-check this comment with Claude';

    const details = document.createElement('div');
    details.className = 'rfc-details';
    details.hidden = true;

    bar.append(btn, details);
    body.appendChild(bar);

    bar._run = async (force) => {
      const text = getText();
      if (!text) return;
      bar._state = 'loading';
      btn.disabled = true;
      btn.className = 'rfc-btn';
      btn.textContent = '⏳ Checking…';
      details.hidden = true;

      const resp = await send({
        type: 'check',
        kind: opts.kind || 'comment',
        id,
        text: text.slice(0, 2500),
        force: !!force,
        context: opts.kind === 'post' ? postContext(el) : threadContext(el)
      });
      if (resp.ok) applyResult(bar, body, resp.result);
      else applyError(bar, body, resp.error || 'Something went wrong.');
    };

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (bar._state === 'loading') return;
      if (bar._state === 'done') {
        details.hidden = !details.hidden;
        return;
      }
      bar._run(false);
    });

    // Free: if this comment was checked before, color it right away from the cache.
    const text = getText();
    send({ type: 'peek', id, text: text.slice(0, 2500) }).then((resp) => {
      if (resp.ok && resp.result && bar._state === 'idle') applyResult(bar, body, resp.result);
    });

    body._rfcBar = bar;
    io.observe(body);
  }

  // ---------- auto mode (check comments as they scroll into view) ----------

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting || !autoOn) continue;
        const bar = e.target._rfcBar;
        if (!bar) continue;
        if (bar._state !== 'idle') {
          io.unobserve(e.target);
          continue;
        }
        if (location.pathname !== autoPath) {
          autoPath = location.pathname;
          autoCount = 0;
        }
        if (autoCount >= AUTO_CAP) continue;
        autoCount++;
        io.unobserve(e.target);
        bar._run(false);
      }
    },
    { threshold: 0.3 }
  );

  function reobserveAll() {
    document.querySelectorAll('.rfc-bar').forEach((bar) => {
      const host = bar.parentElement;
      if (host) {
        io.unobserve(host);
        io.observe(host);
      }
    });
  }

  // ---------- scanning ----------

  function hashText(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  // Small status pill (bottom-left) so you can see the extension is running and what it found.
  const stats = { comments: 0, post: false, error: '' };
  let pill = null;
  let pillHidden = false;
  function updatePill() {
    if (pillHidden || !document.body) return;
    if (!pill || !pill.isConnected) {
      pill = document.createElement('div');
      pill.id = 'rfc-status';
      pill.style.cssText =
        'position:fixed;left:12px;bottom:12px;z-index:2147483647;background:rgba(20,20,22,.92);color:#fff;' +
        'font:12px/1.3 system-ui,sans-serif;padding:6px 10px;border-radius:999px;display:flex;gap:8px;align-items:center;';
      const t = document.createElement('span');
      t.className = 'rfc-status-text';
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '\u00d7';
      x.title = 'Hide this label';
      x.style.cssText = 'background:none;border:0;color:#fff;cursor:pointer;font-size:14px;padding:0;';
      x.addEventListener('click', () => {
        pillHidden = true;
        pill.remove();
      });
      pill.append(t, x);
      document.body.appendChild(pill);
    }
    const bars = document.querySelectorAll('.rfc-bar').length;
    const label = stats.error
      ? 'Fact Check error: ' + stats.error
      : `Fact Check v1.2 on \u00b7 ${bars} buttons \u00b7 ${stats.comments} comments found \u00b7 post ${stats.post ? 'found' : 'not found'}`;
    const span = pill.querySelector('.rfc-status-text');
    if (span.textContent !== label) span.textContent = label; // only when changed, so we don't retrigger the observer
  }

  function scan() {
    try {
      stats.error = '';
      const post = getPost();
      stats.post = !!post;
      if (post && !post.target.querySelector(':scope > .rfc-bar') && postText(post).length >= 15) {
        attach(post.el, post.target, post.id, {
          kind: 'post',
          idleLabel: 'Fact-check post',
          getText: () => postText(post)
        });
      }

      const bodies = new Map();
      document.querySelectorAll(COMMENT_SELECTOR).forEach((el) => {
        const { body, id } = getParts(el);
        if (body) bodies.set(body, { el, id });
      });
      document.querySelectorAll('[id$="-comment-rtjson-content"]').forEach((body) => {
        if (!bodies.has(body)) {
          bodies.set(body, {
            el: body.closest(COMMENT_SELECTOR) || body,
            id: body.id.replace(/-comment-rtjson-content$/, '')
          });
        }
      });
      stats.comments = bodies.size;

      bodies.forEach(({ el, id }, body) => {
        if (body.querySelector(':scope > .rfc-bar')) return;
        const text = textOf(body);
        if (text.length < MIN_LEN || /^\[(deleted|removed)\]$/i.test(text)) return;
        attach(el, body, id || 'h' + hashText(text));
      });
    } catch (e) {
      stats.error = (e && e.message) || String(e);
      console.error('[Reddit Fact Check]', e);
    }
    updatePill();
  }

  let timer = null;
  new MutationObserver((muts) => {
    if (muts.every((m) => m.target.closest && m.target.closest('#rfc-status'))) return;
    clearTimeout(timer);
    timer = setTimeout(scan, 300);
  }).observe(document.body, { childList: true, subtree: true });

  setInterval(scan, 3000);

  chrome.storage.local.get(['auto'], (s) => {
    autoOn = !!(s && s.auto);
    scan();
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.auto) {
      autoOn = !!changes.auto.newValue;
      if (autoOn) reobserveAll();
    }
  });
})();
