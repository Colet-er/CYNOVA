(function () {
  var esc = CY.esc, money = CY.money, badge = CY.badge;
  var view = document.getElementById('view');
  var timers = [];
  var STATUSES = ['new', 'in_discussion', 'proposal_sent', 'in_progress', 'completed', 'closed'];

  /* ------------------------------------------------------------- api */
  async function api(path, opts) {
    opts = opts || {};
    var res = await fetch('/api/admin' + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 401) { location.href = '/admin/login.html'; throw new Error('Not signed in'); }
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function every(ms, fn) { timers.push(setInterval(fn, ms)); }
  function clearTimers() { timers.forEach(clearInterval); timers = []; }

  /* ---------------------------------------------------------- router */
  var routes = {
    dashboard: renderDashboard,
    inquiries: renderInquiries,
    inquiry: renderInquiry,
    messages: renderMessages,
    payments: renderPayments,
    settings: renderSettings,
  };

  // Placeholder shaped like each page, shown while its data loads
  var sk = CY.sk;
  function skeleton(name) {
    var chatCard = '<div class="card">' + sk.line('140px', 16, 'margin-bottom:16px') + sk.chat() + '</div>';
    var pages = {
      dashboard: sk.head() + sk.tiles(4) +
        '<div class="grid-dash" style="margin-top:0"><div class="card">' + sk.line('180px', 16) + sk.line('100%', 190, 'margin-top:16px;border-radius:10px') + '</div>' +
        '<div class="card">' + sk.line('140px', 16, 'margin-bottom:10px') + sk.rows(5, 2) + '</div></div>' +
        sk.table(4, 5),
      inquiries: sk.head() + sk.table(8, 6),
      inquiry: sk.head() + '<div class="detail"><div class="sk-wrap" style="animation:none">' +
        '<div class="card"><dl class="kv">' + sk.kv(6) + '</dl></div>' + sk.table(3, 4) + '</div>' + chatCard + '</div>',
      messages: sk.head() + '<div class="convos" style="height:auto"><div class="card" style="padding:6px 16px">' +
        [1, 2, 3, 4, 5, 6].map(function () {
          return '<div class="sk-row"><div class="sk sk-circle" style="width:36px;height:36px"></div><div style="flex:1">' + sk.line('60%', 12) + sk.line('85%', 10) + '</div></div>';
        }).join('') + '</div>' + chatCard + '</div>',
      payments: sk.head() + sk.tiles(4) + sk.table(4, 5) + sk.table(6, 7),
    };
    return pages[name] ? sk.wrap(pages[name]) : '';
  }
  function routeName() {
    var first = (location.hash.slice(1) || 'dashboard').split('/')[0];
    return routes[first] ? first : 'dashboard';
  }

  function route() {
    clearTimers();
    document.body.classList.remove('nav-open');
    var parts = (location.hash.slice(1) || 'dashboard').split('/');
    var name = routeName();
    var navName = name === 'inquiry' ? 'inquiries' : name;
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('active', a.dataset.nav === navName); });
    var loading = skeleton(name);
    if (loading) { view.innerHTML = loading; view.scrollTop = 0; }
    routes[name](parts[1]).catch(function (e) {
      if (e.message !== 'Not signed in') view.innerHTML = '<div class="alert alert-error">' + esc(e.message) + '</div>';
    });
  }

  async function refreshBadges() {
    try {
      var c = await api('/unread');
      var u = document.getElementById('nav-unread'), p = document.getElementById('nav-pending');
      u.textContent = c.unread; u.hidden = !c.unread;
      p.textContent = c.pending; p.hidden = !c.pending;
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------- dashboard */
  async function renderDashboard() {
    var s = await api('/stats');
    var max = Math.max.apply(null, s.daily.map(function (d) { return d.views; }).concat([1]));
    var bars = s.daily.map(function (d) {
      var h = Math.round(d.views / max * 100);
      return '<div class="bar"><span class="tip">' + esc(CY.date(d.date)) + ': ' + d.views + ' views · ' + d.visitors + ' visitors</span><i style="height:' + h + '%"></i></div>';
    }).join('');

    view.innerHTML =
      '<div class="page-head"><div><h1>Dashboard</h1><span class="muted small">Website traffic, inquiries and payments at a glance</span></div>' +
      '<button class="btn btn-light btn-sm" id="reload">Refresh</button></div>' +
      '<div class="tiles">' +
        tile('Total visits', s.visits.total, s.visits.unique + ' unique visitors', true) +
        tile('Visits today', s.visits.today, s.visits.todayUnique + ' unique today') +
        tile('Visits this month', s.visits.month, s.visits.monthUnique + ' unique this month') +
        tile('Inquiries', s.inquiries.total, s.inquiries.fresh + ' new') +
        tile('Unread messages', s.unread, 'from clients') +
        tile('Collected', money(s.payments.collected), 'confirmed payments') +
        tile('Outstanding', money(s.payments.outstanding), s.payments.overdue + ' overdue installment(s)') +
        tile('Pending notices', s.payments.pendingCount, money(s.payments.pendingAmount) + ' to verify') +
      '</div>' +
      '<div class="grid-dash">' +
        '<div class="card"><div class="card-head"><h2>Page views — last 30 days</h2><span class="small muted">Hover a bar for details</span></div>' +
          '<div class="chart">' + bars + '</div>' +
          '<div class="chart-axis"><span>' + esc(CY.date(s.daily[0].date)) + '</span><span>Today</span></div></div>' +
        '<div class="stack">' +
          '<div class="card"><h2 style="margin-bottom:12px">Top pages</h2><div class="list-rows">' +
            (s.topPages.length ? s.topPages.map(function (p) { return '<div><span class="mono">' + esc(p.path) + '</span><b class="num">' + p.views + '</b></div>'; }).join('') : '<span class="muted small">No visits yet</span>') +
          '</div></div>' +
          '<div class="card"><h2 style="margin-bottom:12px">Top referrers</h2><div class="list-rows">' +
            (s.topReferrers.length ? s.topReferrers.map(function (p) { return '<div><span>' + esc(p.referrer) + '</span><b class="num">' + p.views + '</b></div>'; }).join('') : '<span class="muted small">Direct traffic only so far</span>') +
          '</div></div>' +
        '</div>' +
      '</div>' +
      '<div class="card" style="margin-top:18px"><div class="card-head"><h2>Latest inquiries</h2><a href="#inquiries" class="small">View all →</a></div>' +
        inquiryTable(s.recent, false) + '</div>';

    document.getElementById('reload').onclick = route;
    every(30000, route); // route() clears timers first, so this doesn't stack
  }

  function tile(label, value, sub, accent) {
    return '<div class="tile' + (accent ? ' accent' : '') + '"><small>' + esc(label) + '</small><b>' + esc(value) + '</b><span>' + esc(sub) + '</span></div>';
  }

  function inquiryTable(rows, full) {
    if (!rows.length) return '<p class="empty">No inquiries yet. They will appear here when clients use the contact form.</p>';
    return '<div class="table-wrap"><table><thead><tr><th>Ref</th><th>Client</th><th>Service</th>' + (full ? '<th>Budget</th><th>Payment pref.</th>' : '') +
      '<th>Status</th><th>Received</th>' + (full ? '<th></th>' : '') + '</tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr class="clickable" data-go="#inquiry/' + r.id + '"><td class="mono">' + esc(r.ref) + '</td>' +
          '<td><b>' + esc(r.name) + '</b>' + (r.company ? '<div class="small muted">' + esc(r.company) + '</div>' : '') + '</td>' +
          '<td>' + esc(r.service || '—') + '</td>' +
          (full ? '<td>' + esc(r.budget || '—') + '</td><td>' + esc(CY.label(r.payment_pref)) + '</td>' : '') +
          '<td>' + badge(r.status) + '</td><td class="small">' + esc(CY.date(r.created_at)) + '</td>' +
          (full ? '<td>' + (r.unread ? '<span class="dot" title="Unread messages">' + r.unread + '</span>' : '') + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ------------------------------------------------------- inquiries */
  async function renderInquiries() {
    var rows = await api('/inquiries');
    view.innerHTML =
      '<div class="page-head"><div><h1>Inquiries</h1><span class="muted small">Project requests from the website contact form</span></div>' +
      '<div class="toolbar"><input class="input" id="q" placeholder="Search name, email, ref…">' +
      '<select class="input" id="st"><option value="">All statuses</option>' + STATUSES.map(function (s) { return '<option value="' + s + '">' + CY.label(s) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="card" id="list"></div>';
    var draw = function () {
      var q = document.getElementById('q').value.toLowerCase();
      var st = document.getElementById('st').value;
      document.getElementById('list').innerHTML = inquiryTable(rows.filter(function (r) {
        return (!st || r.status === st) && (!q || [r.name, r.email, r.ref, r.company, r.service].join(' ').toLowerCase().indexOf(q) >= 0);
      }), true);
    };
    document.getElementById('q').oninput = draw;
    document.getElementById('st').onchange = draw;
    draw();
  }

  async function renderInquiry(id) {
    var d = await api('/inquiries/' + id);
    var i = d.inquiry;
    view.innerHTML =
      '<div class="page-head"><div><a href="#inquiries" class="small">← All inquiries</a><h1>' + esc(i.name) + ' <span class="mono muted small">' + esc(i.ref) + '</span></h1></div>' +
      '<div class="toolbar"><select class="input" id="status">' + STATUSES.map(function (s) { return '<option value="' + s + '"' + (s === i.status ? ' selected' : '') + '>' + CY.label(s) + '</option>'; }).join('') + '</select>' +
      '<button class="btn btn-danger btn-sm" id="del">Delete</button></div></div>' +
      '<div class="detail">' +
        '<div class="stack">' +
          '<div class="card"><h2 style="margin-bottom:12px">Client details</h2><dl class="kv">' +
            '<dt>Email</dt><dd><a href="mailto:' + esc(i.email) + '">' + esc(i.email) + '</a></dd>' +
            '<dt>Phone</dt><dd>' + esc(i.phone || '—') + '</dd>' +
            '<dt>Company</dt><dd>' + esc(i.company || '—') + '</dd>' +
            '<dt>Service</dt><dd>' + esc(i.service || '—') + '</dd>' +
            '<dt>Budget</dt><dd>' + esc(i.budget || '—') + '</dd>' +
            '<dt>Timeline</dt><dd>' + esc(i.timeline || '—') + '</dd>' +
            '<dt>Payment pref.</dt><dd>' + esc(CY.label(i.payment_pref)) + '</dd>' +
            '<dt>Received</dt><dd>' + esc(CY.dateTime(i.created_at)) + '</dd>' +
            '<dt>Portal access</dt><dd><span class="mono">' + esc(i.ref) + '</span> / <span class="mono">' + esc(i.access_code) + '</span> <button class="btn btn-light btn-sm" id="copy">Copy portal link</button></dd>' +
          '</dl><div class="msg-box">' + esc(i.message) + '</div></div>' +
          '<div class="card"><div class="card-head"><h2>Payment plans</h2><button class="btn btn-sm" id="new-plan">+ New plan</button></div><div id="plans"></div></div>' +
        '</div>' +
        '<div id="chat-slot"></div>' +
      '</div>';

    document.getElementById('status').onchange = async function () {
      await api('/inquiries/' + id, { method: 'PATCH', body: { status: this.value } });
      CY.toast('Status updated'); refreshChat();
    };
    document.getElementById('del').onclick = async function () {
      if (!confirm('Delete this inquiry, its messages and payment records? This cannot be undone.')) return;
      await api('/inquiries/' + id, { method: 'DELETE' });
      location.hash = '#inquiries';
    };
    document.getElementById('copy').onclick = function () {
      var link = location.origin + '/portal#ref=' + encodeURIComponent(i.ref) + '&code=' + encodeURIComponent(i.access_code);
      navigator.clipboard.writeText(link).then(function () { CY.toast('Portal link copied'); }, function () { prompt('Copy this link:', link); });
    };
    document.getElementById('new-plan').onclick = function () { planModal(i, reloadPlans); };

    drawPlans(d.plans, reloadPlans);
    var refreshChat = mountChat(document.getElementById('chat-slot'), id, i.name);
    refreshBadges();

    async function reloadPlans() {
      var fresh = await api('/inquiries/' + id);
      drawPlans(fresh.plans, reloadPlans);
      refreshChat();
    }
  }

  function drawPlans(plans, reload) {
    var el = document.getElementById('plans');
    if (!plans.length) {
      el.innerHTML = '<p class="muted small" style="margin:0">No payment plan yet. Create one once the project scope and price are agreed — choose full payment or monthly installments.</p>';
      return;
    }
    el.innerHTML = plans.map(function (p) {
      var pct = p.total_amount ? Math.min(100, Math.round(p.paid / p.total_amount * 100)) : 0;
      return '<div class="plan-block">' +
        '<div class="card-head" style="margin-bottom:8px"><div><h3>' + esc(p.project_name) + '</h3><span class="small muted">' +
          (p.plan_type === 'full' ? 'Full payment' : p.months + ' monthly installments' + (p.down_payment ? ' + ' + money(p.down_payment) + ' down' : '')) +
          ' · ' + money(p.paid) + ' of ' + money(p.total_amount) + ' paid</span></div>' +
          '<div class="toolbar">' + badge(p.status) + '<button class="btn btn-danger btn-sm" data-del-plan="' + p.id + '">Remove</button></div></div>' +
        '<div class="progress"><i style="width:' + pct + '%"></i></div>' +
        '<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Item</th><th>Due</th><th class="right">Amount</th><th class="right">Paid</th><th>Status</th><th></th></tr></thead><tbody>' +
        p.installments.map(function (s) {
          var st = s.status !== 'paid' && s.due_date < CY.today() ? 'overdue' : s.status;
          return '<tr><td>' + esc(s.label) + '</td><td class="small">' + esc(CY.date(s.due_date)) + '</td>' +
            '<td class="right num">' + money(s.amount) + '</td><td class="right num">' + money(s.paid_amount) + '</td><td>' + badge(st) + '</td>' +
            '<td class="right">' + (s.status !== 'paid' ? '<button class="btn btn-light btn-sm" data-record="' + s.id + '" data-remaining="' + (s.amount - s.paid_amount) + '" data-label="' + esc(s.label) + '">Record payment</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (p.payments.length ? '<details style="margin-top:10px"><summary class="small">Payment history (' + p.payments.length + ')</summary>' + paymentsTable(p.payments, false) + '</details>' : '') +
        '</div>';
    }).join('');

    el.onclick = async function (e) {
      var rec = e.target.closest('[data-record]');
      var del = e.target.closest('[data-del-plan]');
      var act = e.target.closest('[data-pay-status]');
      if (rec) recordModal(rec.dataset.record, Number(rec.dataset.remaining), rec.dataset.label, reload);
      if (del && confirm('Remove this payment plan and all its payment records?')) {
        await api('/plans/' + del.dataset.delPlan, { method: 'DELETE' }); reload();
      }
      if (act) { await api('/payments/' + act.dataset.id, { method: 'PATCH', body: { status: act.dataset.payStatus } }); reload(); refreshBadges(); }
    };
  }

  function planModal(inq, done) {
    CY.modal(
      '<h2>New payment plan</h2><form class="stack" id="pf">' +
        '<label class="field">Project name<input class="input" name="projectName" required maxlength="160" value="' + esc(inq.service || '') + '"></label>' +
        '<div class="grid-2"><label class="field">Total amount<input class="input" name="total" type="number" min="1" step="0.01" required></label>' +
        '<label class="field">Start / first due date<input class="input" name="startDate" type="date" required value="' + CY.today() + '"></label></div>' +
        '<label class="field">Payment type<select class="input" name="planType"><option value="full">Full payment</option><option value="installment"' + (inq.payment_pref === 'installment' ? ' selected' : '') + '>Monthly installments</option></select></label>' +
        '<div class="grid-2" id="inst-fields"><label class="field">Number of months<input class="input" name="months" type="number" min="2" max="60" value="6"></label>' +
        '<label class="field">Down payment (optional)<input class="input" name="downPayment" type="number" min="0" step="0.01" value="0"></label></div>' +
        '<p class="small muted" id="preview" style="margin:0"></p>' +
        '<div class="alert alert-error" hidden></div>' +
        '<div class="modal-actions"><button type="button" class="btn btn-light" data-close>Cancel</button><button class="btn">Create plan</button></div>' +
      '</form>',
      function (m, close) {
        var f = m.querySelector('form');
        var sync = function () {
          var inst = f.planType.value === 'installment';
          m.querySelector('#inst-fields').hidden = !inst;
          var total = Number(f.total.value) || 0, down = inst ? Number(f.downPayment.value) || 0 : 0, months = Number(f.months.value) || 1;
          m.querySelector('#preview').textContent = !total ? '' : inst
            ? (down ? money(down * 100) + ' down, then ' : '') + months + ' × ' + money(Math.floor((total - down) * 100 / months)) + ' per month'
            : 'One payment of ' + money(total * 100);
        };
        f.addEventListener('input', sync); sync();
        f.addEventListener('submit', async function (e) {
          e.preventDefault();
          var body = Object.fromEntries(new FormData(f).entries());
          body.inquiryId = inq.id;
          try { await api('/plans', { method: 'POST', body: body }); close(); CY.toast('Payment plan created'); done(); }
          catch (ex) { var a = f.querySelector('.alert'); a.textContent = ex.message; a.hidden = false; }
        });
      });
  }

  function recordModal(installmentId, remaining, label, done) {
    CY.modal(
      '<h2>Record payment</h2><p class="small muted">For: ' + esc(label) + '</p><form class="stack">' +
        '<div class="grid-2"><label class="field">Amount<input class="input" name="amount" type="number" min="0.01" step="0.01" required value="' + (remaining / 100).toFixed(2) + '"></label>' +
        '<label class="field">Method<select class="input" name="method"><option>Cash</option><option>GCash</option><option>Maya</option><option>Bank transfer</option><option>Cheque</option><option>Other</option></select></label></div>' +
        '<label class="field">Reference no. (optional)<input class="input" name="reference" maxlength="120"></label>' +
        '<label class="field">Note (optional)<input class="input" name="note" maxlength="500"></label>' +
        '<div class="alert alert-error" hidden></div>' +
        '<div class="modal-actions"><button type="button" class="btn btn-light" data-close>Cancel</button><button class="btn btn-green">Save payment</button></div>' +
      '</form>',
      function (m, close) {
        var f = m.querySelector('form');
        f.addEventListener('submit', async function (e) {
          e.preventDefault();
          var body = Object.fromEntries(new FormData(f).entries());
          body.installmentId = installmentId;
          try { await api('/payments', { method: 'POST', body: body }); close(); CY.toast('Payment recorded'); done(); }
          catch (ex) { var a = f.querySelector('.alert'); a.textContent = ex.message; a.hidden = false; }
        });
      });
  }

  /* ------------------------------------------------------------ chat */
  function mountChat(slot, inquiryId, name) {
    slot.innerHTML =
      '<div class="chat"><div class="chat-head"><div><h2>Conversation</h2><span class="small muted">with ' + esc(name) + '</span></div>' +
      '<a class="small" href="#inquiry/' + inquiryId + '">Open inquiry</a></div>' +
      '<div class="chat-log"></div>' +
      '<form class="chat-form"><textarea class="input" name="body" placeholder="Reply to client…  (Enter to send)" maxlength="4000"></textarea><button class="btn">Send</button></form></div>';
    var log = slot.querySelector('.chat-log');
    var form = slot.querySelector('form');
    var sig = '';
    async function refresh() {
      var d = await api('/inquiries/' + inquiryId);
      var s = d.messages.map(function (m) { return m.id; }).join(',');
      if (s !== sig) { CY.renderMessages(log, d.messages, 'admin'); sig = s; }
    }
    CY.enterToSend(form.body, form);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var body = form.body.value.trim();
      if (!body) return;
      form.body.value = '';
      try { await api('/inquiries/' + inquiryId + '/messages', { method: 'POST', body: { body: body } }); refresh(); }
      catch (ex) { form.body.value = body; CY.toast(ex.message); }
    });
    refresh();
    every(5000, refresh);
    return refresh;
  }

  /* -------------------------------------------------------- messages */
  async function renderMessages(id) {
    var rows = await api('/inquiries');
    view.innerHTML =
      '<div class="page-head"><div><h1>Messages</h1><span class="muted small">Conversations with clients from their portal</span></div></div>' +
      '<div class="convos"><div class="convo-list" id="clist"></div><div id="chat-slot">' +
      (id ? '' : '<div class="card empty">Select a conversation to start chatting.</div>') + '</div></div>';

    function drawList(list) {
      document.getElementById('clist').innerHTML = list.length ? list.map(function (r) {
        return '<a class="convo' + (String(r.id) === String(id) ? ' active' : '') + '" href="#messages/' + r.id + '">' +
          '<div class="top"><b>' + esc(r.name) + '</b>' + (r.unread && String(r.id) !== String(id) ? '<span class="dot">' + r.unread + '</span>' : '<span class="small muted">' + esc(CY.date(r.last_at || r.created_at)) + '</span>') + '</div>' +
          '<p>' + (r.last_sender === 'admin' ? 'You: ' : '') + esc(r.last_message || '') + '</p></a>';
      }).join('') : '<p class="empty">No conversations yet.</p>';
    }
    drawList(rows);
    if (id) {
      var r = rows.find(function (x) { return String(x.id) === String(id); });
      if (r) { mountChat(document.getElementById('chat-slot'), id, r.name); refreshBadges(); }
    }
    every(8000, async function () { drawList(await api('/inquiries')); });
  }

  /* -------------------------------------------------------- payments */
  function paymentsTable(list, withClient) {
    if (!list.length) return '<p class="empty">No payments recorded yet.</p>';
    return '<div class="table-wrap"><table><thead><tr><th>Date</th>' + (withClient ? '<th>Client</th>' : '') + '<th>For</th><th class="right">Amount</th><th>Method</th><th>Reference</th><th>Status</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        return '<tr><td class="small">' + esc(CY.dateTime(p.created_at)) + '</td>' +
          (withClient ? '<td><a href="#inquiry/' + p.inquiry_id + '"><b>' + esc(p.client_name) + '</b></a><div class="small muted">' + esc(p.project_name) + '</div></td>' : '') +
          '<td class="small">' + esc(p.installment_label || '—') + '</td><td class="right num"><b>' + money(p.amount) + '</b></td>' +
          '<td>' + esc(p.method) + '</td><td class="mono small">' + esc(p.reference || '—') + '</td>' +
          '<td>' + badge(p.status) + '<div class="small muted">' + (p.submitted_by === 'client' ? 'by client' : 'by admin') + '</div></td>' +
          '<td class="right" style="white-space:nowrap">' + (p.status === 'pending'
            ? '<button class="btn btn-green btn-sm" data-pay-status="confirmed" data-id="' + p.id + '">Confirm</button> <button class="btn btn-danger btn-sm" data-pay-status="rejected" data-id="' + p.id + '">Reject</button>'
            : p.status === 'confirmed'
              ? '<a class="btn btn-sm" href="/receipt?id=' + p.id + '&admin=1" target="_blank" rel="noopener">Receipt</a> ' +
                '<button class="btn btn-light btn-sm" data-pay-status="rejected" data-id="' + p.id + '" title="Mark as not received">Void</button>'
              : '') +
          '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  async function renderPayments() {
    var res = await Promise.all([api('/plans'), api('/payments'), api('/stats')]);
    var plans = res[0], payments = res[1], s = res[2];
    view.innerHTML =
      '<div class="page-head"><div><h1>Payments</h1><span class="muted small">Full payments and monthly installments from clients</span></div></div>' +
      '<div class="tiles">' +
        tile('Collected', money(s.payments.collected), 'confirmed payments', true) +
        tile('Outstanding balance', money(s.payments.outstanding), 'across all plans') +
        tile('Pending verification', s.payments.pendingCount, money(s.payments.pendingAmount)) +
        tile('Overdue installments', s.payments.overdue, 'past due date') +
      '</div>' +
      '<div class="card" style="margin-top:18px"><div class="card-head"><h2>Payment plans</h2><span class="small muted">Create plans from an inquiry\'s page</span></div>' +
      (plans.length ? '<div class="table-wrap"><table><thead><tr><th>Client</th><th>Project</th><th>Type</th><th class="right">Total</th><th class="right">Paid</th><th class="right">Balance</th><th>Next due</th><th>Status</th></tr></thead><tbody>' +
        plans.map(function (p) {
          return '<tr class="clickable" data-go="#inquiry/' + p.inquiry_id + '"><td><b>' + esc(p.client_name) + '</b><div class="small muted mono">' + esc(p.ref) + '</div></td>' +
            '<td>' + esc(p.project_name) + '</td><td>' + (p.plan_type === 'full' ? 'Full' : 'Installment (' + p.months + ' mo)') + '</td>' +
            '<td class="right num">' + money(p.total_amount) + '</td><td class="right num">' + money(p.paid) + '</td><td class="right num">' + money(p.balance) + '</td>' +
            '<td class="small">' + (p.next_due ? esc(CY.date(p.next_due)) + '<div class="muted">' + money(p.next_amount) + '</div>' : '—') + '</td><td>' + badge(p.status) + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="empty">No payment plans yet. Open an inquiry and click “New plan”.</p>') +
      '</div>' +
      '<div class="card" style="margin-top:18px" id="txns"><div class="card-head"><h2>Transactions</h2><span class="small muted">Client payment notices need your confirmation</span></div>' +
      paymentsTable(payments, true) + '</div>';

    document.getElementById('txns').onclick = async function (e) {
      var b = e.target.closest('[data-pay-status]');
      if (!b) return;
      if (b.dataset.payStatus === 'rejected' && !confirm('Mark this payment as rejected / not received?')) return;
      await api('/payments/' + b.dataset.id, { method: 'PATCH', body: { status: b.dataset.payStatus } });
      CY.toast('Payment ' + b.dataset.payStatus); refreshBadges(); renderPayments();
    };
  }

  /* -------------------------------------------------------- settings */
  async function renderSettings() {
    view.innerHTML =
      '<div class="page-head"><h1>Settings</h1></div>' +
      '<div class="card" style="max-width:460px"><h2 style="margin-bottom:12px">Change password</h2><form class="stack" id="pw">' +
        '<label class="field">Current password<input class="input" type="password" name="current" required autocomplete="current-password"></label>' +
        '<label class="field">New password<input class="input" type="password" name="next" required minlength="8" autocomplete="new-password"></label>' +
        '<label class="field">Confirm new password<input class="input" type="password" name="confirm" required autocomplete="new-password"></label>' +
        '<div class="alert" hidden></div><button class="btn">Update password</button></form></div>';
    var f = document.getElementById('pw');
    f.onsubmit = async function (e) {
      e.preventDefault();
      var a = f.querySelector('.alert');
      a.hidden = false;
      if (f.next.value !== f.confirm.value) { a.className = 'alert alert-error'; a.textContent = 'New passwords do not match.'; return; }
      try {
        await api('/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } });
        a.className = 'alert alert-ok'; a.textContent = 'Password updated.'; f.reset();
      } catch (ex) { a.className = 'alert alert-error'; a.textContent = ex.message; }
    };
  }

  /* ------------------------------------------------------------ boot */
  view.addEventListener('click', function (e) {
    var row = e.target.closest('[data-go]');
    if (row && !e.target.closest('a, button')) location.hash = row.dataset.go;
  });
  document.getElementById('menu').onclick = function () { document.body.classList.toggle('nav-open'); };
  document.getElementById('logout').onclick = async function () {
    await fetch('/api/admin/logout', { method: 'POST' });
    location.href = '/admin/login.html';
  };

  view.innerHTML = skeleton(routeName()) || view.innerHTML; // while the session is checked
  api('/me').then(function (me) {
    CY.setCurrency(me.currency);
    document.getElementById('me').textContent = me.email;
    window.addEventListener('hashchange', route);
    route();
    refreshBadges();
    setInterval(refreshBadges, 15000);
  }).catch(function () {});
})();
