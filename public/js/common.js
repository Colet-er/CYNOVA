// Shared helpers for the client portal and admin dashboard.
window.CY = (function () {
  var currency = 'PHP';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(cents) {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency }).format((cents || 0) / 100); }
    catch (e) { return currency + ' ' + ((cents || 0) / 100).toFixed(2); }
  }
  function parseDate(s) { return s ? new Date(String(s).replace(' ', 'T')) : null; }
  function date(s) {
    var d = parseDate(s);
    return d ? d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
  }
  function dateTime(s) {
    var d = parseDate(s);
    return d ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function label(s) { return String(s || '').replace(/_/g, ' '); }

  var statusColors = {
    new: 'b-blue', in_discussion: 'b-amber', proposal_sent: 'b-amber', in_progress: 'b-blue', completed: 'b-green', closed: '',
    paid: 'b-green', partial: 'b-amber', unpaid: '', overdue: 'b-red', active: 'b-blue',
    confirmed: 'b-green', pending: 'b-amber', rejected: 'b-red'
  };
  function badge(status) { return '<span class="badge ' + (statusColors[status] || '') + '">' + esc(label(status)) + '</span>'; }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  }

  // Render a chat log. `mine` is the sender value that should appear on the right.
  function renderMessages(el, messages, mine) {
    var nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (!messages.length) { el.innerHTML = '<p class="empty">No messages yet.</p>'; return; }
    el.innerHTML = messages.map(function (m) {
      if (m.sender === 'system') return '<div class="msg system">' + esc(m.body) + '<time>' + esc(dateTime(m.created_at)) + '</time></div>';
      var me = m.sender === mine;
      var who = m.sender === 'admin' ? 'CYNOVA Team' : 'Client';
      return '<div class="msg ' + (me ? 'me' : 'them') + '">' + (me ? '' : '<span class="who">' + who + '</span>') +
        esc(m.body) + '<time>' + esc(dateTime(m.created_at)) + '</time></div>';
    }).join('');
    if (nearBottom || el.dataset.first !== '1') { el.scrollTop = el.scrollHeight; el.dataset.first = '1'; }
  }

  // Submit chat on Enter (Shift+Enter for a newline).
  function enterToSend(textarea, form) {
    textarea.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
    });
  }

  function modal(html, onMount) {
    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = '<div class="modal" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(back);
    var close = function () { back.remove(); document.removeEventListener('keydown', onKey); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('click', function (e) { if (e.target === back || e.target.closest('[data-close]')) close(); });
    if (onMount) onMount(back.querySelector('.modal'), close);
    var first = back.querySelector('input, select, textarea');
    if (first) first.focus();
    return close;
  }

  /* ---------- loading skeletons (placeholders shaped like the content) */
  var sk = {
    line: function (w, h, style) {
      return '<div class="sk sk-line" style="width:' + (w || '100%') + (h ? ';height:' + h + 'px' : '') + (style ? ';' + style : '') + '"></div>';
    },
    // Wraps a skeleton so screen readers announce loading
    wrap: function (html) {
      return '<div class="sk-wrap" aria-busy="true"><span class="sr-only" role="status">Loading…</span>' + html + '</div>';
    },
    head: function () {
      return '<div class="page-head"><div>' + sk.line('210px', 26) + sk.line('300px', 12) + '</div></div>';
    },
    tiles: function (n) {
      var out = '';
      for (var i = 0; i < n; i++) out += '<div class="tile">' + sk.line('45%', 10) + sk.line('65%', 26, 'margin:10px 0') + sk.line('55%', 10) + '</div>';
      return '<div class="tiles">' + out + '</div>';
    },
    rows: function (n, cols) {
      var widths = ['18%', '26%', '14%', '12%', '16%', '10%', '8%'];
      var out = '';
      for (var r = 0; r < n; r++) {
        out += '<div class="sk-row">';
        for (var c = 0; c < cols; c++) out += sk.line(widths[c % widths.length], 12, 'flex:' + (c === 1 ? 2 : 1));
        out += '</div>';
      }
      return out;
    },
    table: function (n, cols) {
      return '<div class="card">' + sk.line('160px', 16, 'margin-bottom:14px') + sk.rows(n, cols) + '</div>';
    },
    chat: function () {
      var sides = [['62%', 'start'], ['48%', 'end'], ['70%', 'start'], ['40%', 'end'], ['56%', 'start']];
      return '<div class="sk-chat">' + sides.map(function (s) {
        return '<div class="sk sk-bubble" style="width:' + s[0] + ';align-self:flex-' + s[1] + '"></div>';
      }).join('') + '</div>';
    },
    kv: function (n) {
      var out = '';
      for (var i = 0; i < n; i++) out += '<dt>' + sk.line('80px', 12, 'margin:4px 0') + '</dt><dd>' + sk.line((110 + (i * 37) % 90) + 'px', 12, 'margin:4px 0') + '</dd>';
      return out;
    },
  };

  return {
    sk: sk,
    esc: esc, money: money, date: date, dateTime: dateTime, today: today, label: label, badge: badge,
    toast: toast, renderMessages: renderMessages, enterToSend: enterToSend, modal: modal,
    setCurrency: function (c) { if (c) currency = c; }
  };
})();
