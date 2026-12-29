// Review layer: inline edits, highlights and comments, kept in this browser's localStorage.
// If the repo has a sdm-blog-review.json (an exported review), visitors without a review of their own see that one.
// data-rv="start-end" is the element's innerHTML range in original.html, so exports splice only what changed.
(function () {
  'use strict';
  var VERSION = document.currentScript.dataset.version;
  var KEY = 'sdm-blog-review:' + VERSION;
  var blocks = {}, original = {}, comments = [], editing = false, shared = null, saveTimer;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }
  function unwrap(m) {
    var p = m.parentNode;
    while (m.firstChild) p.insertBefore(m.firstChild, m);
    p.removeChild(m); p.normalize();
  }
  function clean(html) {
    var t = document.createElement('template');
    t.innerHTML = html;
    t.content.querySelectorAll('mark.rvw-mark').forEach(unwrap);
    // Browsers copy the highlight color into a styled span when text is typed over a highlight.
    t.content.querySelectorAll('span[style*="rgba(255, 205, 50"]').forEach(function (n) {
      n.style.removeProperty('background-color');
      if (!n.getAttribute('style')) n.removeAttribute('style');
      if (!n.attributes.length) unwrap(n);
    });
    return t.innerHTML;
  }
  // Imported files come from other people: drop anything that could run code.
  function sanitize(html) {
    var t = document.createElement('template');
    t.innerHTML = html;
    t.content.querySelectorAll('script,iframe,object,embed,style,link,meta,form,base').forEach(function (n) { n.remove(); });
    t.content.querySelectorAll('*').forEach(function (n) {
      Array.from(n.attributes).forEach(function (a) {
        if (/^on/i.test(a.name) || a.name === 'srcdoc' || /^\s*(javascript|data):/i.test(a.value.replace(/[\u0000-\u0020]/g, ''))) n.removeAttribute(a.name);
      });
    });
    return t.innerHTML;
  }
  function text(html) {
    var t = document.createElement('template');
    t.innerHTML = html.replace(/<br\s*\/?>/gi, '\n');
    return t.content.textContent.replace(/\s+/g, ' ').trim();
  }
  function isChanged(id) { return clean(blocks[id].innerHTML) !== original[id]; }
  function changedIds() { return Object.keys(blocks).filter(isChanged); }

  // ---- storage
  function snapshot() {
    var html = {};
    Object.keys(blocks).forEach(function (id) {
      if (blocks[id].innerHTML !== original[id]) html[id] = blocks[id].innerHTML;
    });
    return { version: VERSION, blocks: html, comments: comments };
  }
  function save() {
    clearTimeout(saveTimer);
    try {
      localStorage.setItem(KEY, JSON.stringify(snapshot()));
      status.textContent = 'Saved in this browser';
    } catch (e) {
      status.textContent = 'NOT saved: browser storage is unavailable. Export before closing.';
    }
  }
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(function () { save(); render(); }, 400); }
  // A review of the previous version of the post keeps its comments, and its edits to text that has not changed since.
  function upgrade(d) {
    var prev = window.RVW_PREVIOUS;
    if (!d || !prev || d.version !== prev.version) return d;
    var html = {};
    Object.keys(d.blocks || {}).forEach(function (id) { if (prev.map[id]) html[prev.map[id]] = d.blocks[id]; });
    return { version: VERSION, blocks: html, comments: d.comments };
  }
  function restore(data) {
    Object.keys(blocks).forEach(function (id) {
      var h = Object.prototype.hasOwnProperty.call(data.blocks || {}, id) ? sanitize(String(data.blocks[id])) : original[id];
      if (blocks[id].innerHTML !== h) blocks[id].innerHTML = h;
    });
    comments = (data.comments || []).map(function (c) {
      return { id: String(c.id).replace(/[^\w-]/g, ''), quote: String(c.quote || ''), note: String(c.note || ''), figure: c.figure ? String(c.figure) : undefined };
    });
  }

  // ---- highlights
  function selectedNodes(range) {
    var out = [];
    Object.keys(blocks).forEach(function (id) {
      if (!range.intersectsNode(blocks[id])) return;
      var w = document.createTreeWalker(blocks[id], NodeFilter.SHOW_TEXT), n;
      while ((n = w.nextNode())) {
        if (!range.intersectsNode(n) || n.parentElement.closest('svg')) continue;
        var s = n === range.startContainer ? range.startOffset : 0;
        var e = n === range.endContainer ? range.endOffset : n.length;
        if (e > s) out.push([n, s, e]);
      }
    });
    return out;
  }
  function highlight(range, focusNote) {
    var quote = range.toString().replace(/\s+/g, ' ').trim(), nodes = selectedNodes(range);
    if (!quote || !nodes.length) return;
    var id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    nodes.forEach(function (x) {
      var n = x[0];
      if (x[2] < n.length) n.splitText(x[2]);
      if (x[1] > 0) n = n.splitText(x[1]);
      var m = el('mark', { 'class': 'rvw-mark', 'data-c': id });
      n.parentNode.insertBefore(m, n); m.appendChild(n);
    });
    comments.push({ id: id, quote: quote, note: '' });
    getSelection().removeAllRanges();
    finishAdd(id, focusNote);
  }
  function finishAdd(id, focusNote) {
    save(); render();
    if (focusNote) { showSide(true); var t = side.querySelector('[data-card="' + id + '"] textarea'); if (t) t.focus(); }
  }
  function removeComment(id) {
    document.querySelectorAll('mark[data-c="' + id + '"]').forEach(unwrap);
    comments = comments.filter(function (c) { return c.id !== id; });
    save(); render();
  }
  function reveal(n) {
    if (!n) return;
    for (var d = n.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    n.scrollIntoView({ block: 'center' });
    n.classList.add('rvw-flash');
    setTimeout(function () { n.classList.remove('rvw-flash'); }, 1400);
  }

  // ---- word diff for the sidebar
  function diff(a, b) {
    var A = a.split(/(\s+)/), B = b.split(/(\s+)/), s = 0, ea = A.length, eb = B.length, out = el('div', { 'class': 'rvw-diff' });
    while (s < ea && s < eb && A[s] === B[s]) s++;
    while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
    var pre = A.slice(Math.max(0, s - 12), s).join(''), post = A.slice(ea, ea + 12).join('');
    out.appendChild(document.createTextNode((s > 12 ? '…' : '') + pre));
    if (ea > s) out.appendChild(el('del', { text: A.slice(s, ea).join('') }));
    out.appendChild(document.createTextNode(' '));
    if (eb > s) out.appendChild(el('ins', { text: B.slice(s, eb).join('') }));
    out.appendChild(document.createTextNode(post + (A.length - ea > 12 ? '…' : '')));
    if (a === b) out.textContent = 'Formatting only: ' + a.slice(0, 80);
    return out;
  }

  // ---- UI
  var status = el('p', { 'class': 'rvw-note', role: 'status', text: 'Edits and comments are saved in this browser only' });
  var list = el('div');
  var side = el('aside', { 'class': 'rvw-ui rvw-side', 'aria-label': 'Review comments and edits' }, [
    el('button', { type: 'button', text: 'Close', onclick: function () { showSide(false); } }), status, list]);
  var editBtn = el('button', { type: 'button', 'aria-pressed': 'false', text: 'Edit text', onclick: function () { setEditing(!editing); } });
  var sideBtn = el('button', { type: 'button', 'aria-pressed': 'false', onclick: function () { showSide(side.hidden); } });
  var file = el('input', { type: 'file', accept: '.json,application/json', hidden: '', onchange: importFile });
  var sharedBtn = el('button', { type: 'button', text: 'Load shared review', hidden: '', onclick: function () {
    if (hasReview() && !confirm('This replaces the comments and edits in this browser with the shared review. Export yours first to keep them. Continue?')) return;
    showShared(); save();
  } });
  var bar = el('div', { 'class': 'rvw-ui rvw-bar', role: 'toolbar', 'aria-label': 'Review tools' }, [
    editBtn, sideBtn,
    el('button', { type: 'button', text: 'Download HTML', onclick: exportHtml }),
    el('button', { type: 'button', text: 'Export review', onclick: exportReview }),
    el('button', { type: 'button', text: 'Import review', onclick: function () { file.click(); } }), sharedBtn, file]);
  var pop = el('div', { 'class': 'rvw-ui rvw-pop' }, [
    el('button', { type: 'button', text: 'Highlight', onclick: function () { useSelection(false); } }),
    el('button', { type: 'button', text: 'Comment', onclick: function () { useSelection(true); } })]);
  pop.hidden = true; side.hidden = true;
  pop.addEventListener('mousedown', function (e) { e.preventDefault(); });

  function useSelection(note) {
    var s = getSelection();
    if (s.rangeCount) highlight(s.getRangeAt(0).cloneRange(), note);
    pop.hidden = true;
  }
  function showSide(on) { side.hidden = !on; sideBtn.setAttribute('aria-pressed', String(on)); }
  function setEditing(on) {
    editing = on;
    editBtn.setAttribute('aria-pressed', String(on));
    editBtn.textContent = on ? 'Editing: click any text' : 'Edit text';
    document.body.classList.toggle('rvw-editing', on);
    Object.keys(blocks).forEach(function (id) {
      if (blocks[id].closest('summary')) return; // clicks there open and close the section
      if (on) blocks[id].setAttribute('contenteditable', 'true'); else blocks[id].removeAttribute('contenteditable');
    });
  }
  function render() {
    var ids = changedIds();
    Object.keys(blocks).forEach(function (id) { blocks[id].classList.toggle('rvw-changed', ids.indexOf(id) >= 0); });
    sideBtn.textContent = 'Comments (' + comments.length + ') · Edits (' + ids.length + ')';
    list.textContent = '';
    list.appendChild(el('h5', { text: 'Comments' }));
    if (!comments.length) list.appendChild(el('p', { 'class': 'rvw-note', text: 'Select text in the post, then choose Highlight or Comment.' }));
    comments.forEach(function (c) {
      var ta = el('textarea', { placeholder: 'Add a note', 'aria-label': 'Note', oninput: function () { c.note = ta.value; clearTimeout(saveTimer); saveTimer = setTimeout(save, 300); } });
      ta.value = c.note;
      list.appendChild(el('div', { 'class': 'rvw-card', 'data-card': c.id }, [
        el('div', { 'class': 'rvw-quote', text: c.figure ? c.quote : '“' + c.quote + '”', onclick: function () { reveal(c.figure ? document.getElementById(c.figure) : document.querySelector('mark[data-c="' + c.id + '"]')); } }),
        ta, el('button', { type: 'button', text: 'Delete', onclick: function () { removeComment(c.id); } })]));
    });
    list.appendChild(el('h5', { text: 'Edits' }));
    if (!ids.length) list.appendChild(el('p', { 'class': 'rvw-note', text: 'Turn on Edit text, then click a paragraph, heading or caption.' }));
    ids.forEach(function (id) {
      list.appendChild(el('div', { 'class': 'rvw-card' }, [
        diff(text(original[id]), text(clean(blocks[id].innerHTML))),
        el('button', { type: 'button', text: 'Show', onclick: function () { reveal(blocks[id]); } }),
        el('button', { type: 'button', text: 'Undo this edit', onclick: function () { blocks[id].innerHTML = original[id]; save(); render(); } })]));
    });
  }

  // ---- export / import
  function download(name, type, body) {
    var a = el('a', { href: URL.createObjectURL(new Blob([body], { type: type })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }
  function splice(src) {
    changedIds().map(function (id) { return id.split('-').map(Number).concat(id); })
      .sort(function (a, b) { return b[0] - a[0]; })
      .forEach(function (r) { src = src.slice(0, r[0]) + clean(blocks[r[2]].innerHTML) + src.slice(r[1]); });
    return src;
  }
  function exportHtml() {
    fetch('original.html?v=' + VERSION).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(function (src) { download('snap-decision-models.html', 'text/html', splice(src)); })
      .catch(function (e) { alert('Could not build the HTML (' + e.message + '). Use Export review instead.'); });
  }
  function exportReview() {
    var d = snapshot();
    d.edits = changedIds().map(function (id) { return { range: id, before: original[id], after: clean(blocks[id].innerHTML) }; });
    download('sdm-blog-review.json', 'application/json', JSON.stringify(d, null, 2));
  }
  function importFile() {
    var f = file.files[0]; file.value = '';
    if (!f) return;
    f.text().then(function (t) {
      var d = upgrade(JSON.parse(t));
      if (d.version !== VERSION) throw new Error('it was made from a different version of the post');
      if ((comments.length || changedIds().length) && !confirm('Importing replaces the comments and edits in this browser. Continue?')) return;
      restore(d); save(); render(); showSide(true);
    }).catch(function (e) { alert('Could not import that file: ' + e.message); });
  }

  function hasReview() { return comments.length > 0 || changedIds().length > 0; }
  function showShared() {
    restore(shared); render(); showSide(true);
    status.textContent = 'Showing the shared review. Changes you make are saved in this browser only.';
  }
  function loadShared() {
    fetch('sdm-blog-review.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d) return;
      d = upgrade(d);
      if (d.version !== VERSION) { status.textContent = 'The shared review was made from a different version of the post, so it is not shown.'; return; }
      shared = d;
      sharedBtn.hidden = false;
      if (!hasReview()) showShared();
    }).catch(function () { status.textContent = 'The shared review could not be loaded.'; });
  }

  // ---- start
  document.querySelectorAll('[data-rv]').forEach(function (n) { blocks[n.dataset.rv] = n; original[n.dataset.rv] = n.innerHTML; });
  try { var saved = JSON.parse(localStorage.getItem(KEY));
    if (!saved && window.RVW_PREVIOUS) saved = upgrade(JSON.parse(localStorage.getItem('sdm-blog-review:' + window.RVW_PREVIOUS.version)));
    if (saved) restore(saved); } catch (e) { /* unreadable or blocked storage: start fresh */ }
  document.querySelectorAll('figure[id]').forEach(function (f) {
    var b = el('button', { type: 'button', text: 'Comment on figure', onclick: function () {
      var cap = f.querySelector('figcaption strong'), id = 'c' + Date.now().toString(36);
      comments.push({ id: id, quote: cap ? cap.textContent.trim() : f.id, note: '', figure: f.id });
      finishAdd(id, true);
    } });
    f.appendChild(el('div', { 'class': 'rvw-ui rvw-figbtn' }, [b]));
  });
  [side, bar, pop].forEach(function (n) { document.body.appendChild(n); });
  render();
  loadShared();

  document.addEventListener('selectionchange', function () {
    var s = getSelection();
    if (!s.rangeCount || s.isCollapsed || !selectedNodes(s.getRangeAt(0)).length) { pop.hidden = true; return; }
    var r = s.getRangeAt(0).getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - 190)) + scrollX + 'px';
    pop.style.top = r.bottom + scrollY + 8 + 'px';
    pop.hidden = false;
  });
  document.addEventListener('input', function (e) { if (e.target.closest && e.target.closest('[data-rv]')) saveSoon(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.closest('[data-rv][contenteditable]')) { e.preventDefault(); document.execCommand('insertLineBreak'); }
  });
  document.addEventListener('paste', function (e) {
    if (!e.target.closest || !e.target.closest('[data-rv][contenteditable]')) return;
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, ' '));
  });
  document.addEventListener('click', function (e) {
    var m = e.target.closest && e.target.closest('mark.rvw-mark');
    if (!m || editing) return;
    showSide(true); reveal(side.querySelector('[data-card="' + m.dataset.c + '"]'));
  });
  addEventListener('pagehide', function () { if (saveTimer) save(); });
})();
