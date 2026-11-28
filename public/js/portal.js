(function () {
  var esc = CY.esc, money = CY.money;
  var creds = null;
  var state = null;
  var pollTimer = null;
  var lastSig = '';

  var $ = function (id) { return document.getElementById(id); };

  function saveCreds(c) { try { localStorage.setItem('cyn_portal', JSON.stringify(c)); } catch (e) {} }
  function loadCreds() { try { return JSON.parse(localStorage.getItem('cyn_portal') || 'null'); } catch (e) { return null; } }
  function clearCreds() { try { localStorage.removeItem('cyn_portal'); } catch (e) {} }

  async function api(path, opts) {
    opts = opts || {};
    var res = await fetch('/api/portal/' + encodeURIComponent(creds.ref) + (path || ''), {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': creds.code },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { var err = new Error(data.error || 'Request failed'); err.status = res.status; throw err; }
    return data;
  }

  function showLogin(msg) {
    clearInterval(pollTimer);
    $('app').hidden = true; $('app').removeAttribute('aria-busy'); $('who').hidden = true; $('login').hidden = false;
    if (msg) { $('login-error').textContent = msg; $('login-error').hidden = false; }
  }

  function showSkeleton() {
    var sk = CY.sk;
    $('login').hidden = true; $('app').hidden = false; $('who').hidden = true;
    $('app').setAttribute('aria-busy', 'true');
    $('p-status').innerHTML = '';
    $('p-info').innerHTML = sk.kv(5);
    $('chat-log').innerHTML = sk.chat();
    $('plans').innerHTML =
      sk.line('55%', 16) + sk.line('35%', 11) + sk.line('100%', 8, 'margin:14px 0;border-radius:99px') +
      '<div class="plan-sum">' + [1, 2, 3].map(function () { return '<div>' + sk.line('40%', 10) + sk.line('75%', 18) + '</div>'; }).join('') + '</div>' +
      sk.rows(4, 4);
    lastSig = ''; // chat log was replaced, so redraw messages when data arrives
  }

  async function open(c) {
    creds = { ref: c.ref.trim().toUpperCase(), code: c.code.trim().toUpperCase() };
    showSkeleton();
    try {
      var cfg = await fetch('/api/config').then(function (r) { return r.json(); });
      CY.setCurrency(cfg.currency);
      state = await api('');
    } catch (e) {
      clearCreds();
      return showLogin(e.status === 401 ? 'That reference and access code don\'t match. Please check and try again.' : 'Could not connect. Please try again.');
    }
    saveCreds(creds);
    $('app').removeAttribute('aria-busy');
    $('login').hidden = true; $('app').hidden = false; $('who').hidden = false;
    $('who-ref').textContent = creds.ref;
    render();
    clearInterval(pollTimer);
    pollTimer = setInterval(refresh, 5000);
  }

  async function refresh() {
    try { state = await api(''); render(); }
    catch (e) { if (e.status === 401) showLogin('Your session ended. Please sign in again.'); }
  }

  function render() {
    var i = state.inquiry;
    $('p-status').innerHTML = CY.badge(i.status);
    $('p-info').innerHTML =
      '<dt>Reference</dt><dd class="mono">' + esc(i.ref) + '</dd>' +
      '<dt>Name</dt><dd>' + esc(i.name) + '</dd>' +
      (i.company ? '<dt>Company</dt><dd>' + esc(i.company) + '</dd>' : '') +
      '<dt>Service</dt><dd>' + esc(i.service || '—') + '</dd>' +
      '<dt>Submitted</dt><dd>' + esc(CY.date(i.created_at)) + '</dd>';

    var sig = JSON.stringify(state.messages.map(function (m) { return m.id; }));
    if (sig !== lastSig) { CY.renderMessages($('chat-log'), state.messages, 'client'); lastSig = sig; }

    renderPlans();
  }

  function renderPlans() {
    var el = $('plans');
    if (!state.plans.length) {
      el.innerHTML = '<p class="muted small" style="margin:0">No payment plan yet. Once we agree on the project scope, your payment schedule (full payment or monthly installments) will appear here.</p>';
      return;
    }
    el.innerHTML = state.plans.map(function (p) {
      var pct = p.total_amount ? Math.min(100, Math.round(p.paid / p.total_amount * 100)) : 0;
      var pending = p.payments.filter(function (x) { return x.status === 'pending'; });
      return '<div class="plan">' +
        '<div class="card-head" style="margin-bottom:6px"><div><h3>' + esc(p.project_name) + '</h3><span class="small muted">' +
          (p.plan_type === 'full' ? 'Full payment' : p.months + ' monthly installments') + '</span></div>' + CY.badge(p.status) + '</div>' +
        '<div class="progress"><i style="width:' + pct + '%"></i></div>' +
        '<div class="plan-sum"><div><small>Total</small><b>' + money(p.total_amount) + '</b></div>' +
          '<div><small>Paid</small><b>' + money(p.paid) + '</b></div>' +
          '<div><small>Balance</small><b>' + money(p.balance) + '</b></div></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Item</th><th>Due</th><th class="right">Amount</th><th>Status</th></tr></thead><tbody>' +
        p.installments.map(function (s) {
          var st = s.status !== 'paid' && s.due_date < CY.today() ? 'overdue' : s.status;
          return '<tr><td>' + esc(s.label) + '</td><td>' + esc(CY.date(s.due_date)) + '</td><td class="right num">' + money(s.amount) + '</td><td>' + CY.badge(st) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        paymentsList(p.payments) +
        (pending.length ? '<p class="small muted" style="margin:10px 0 0">' + pending.length + ' payment notice(s) awaiting confirmation.</p>' : '') +
        (p.status !== 'paid' ? '<div style="margin-top:12px"><button class="btn btn-sm" data-pay="' + p.id + '">I\'ve made a payment</button></div>' : '') +
        '</div>';
    }).join('');
  }

  function paymentsList(payments) {
    if (!payments.length) return '';
    return '<h4 style="margin:16px 0 6px">Payments &amp; receipts</h4>' +
      '<div class="table-wrap"><table><thead><tr><th>Date</th><th>For</th><th class="right">Amount</th><th>Status</th><th></th></tr></thead><tbody>' +
      payments.map(function (x) {
        return '<tr><td class="small" style="white-space:nowrap">' + esc(CY.date(x.created_at)) + '</td><td class="small">' + esc(x.installment_label || '—') + '</td>' +
          '<td class="right num" style="white-space:nowrap">' + money(x.amount) + '</td><td>' + CY.badge(x.status) + '</td>' +
          '<td class="right" style="white-space:nowrap">' + (x.status === 'confirmed'
            ? '<a class="btn btn-sm btn-light" href="/receipt?id=' + x.id + '" target="_blank" rel="noopener">View receipt</a>'
            : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function payModal(planId) {
    var plan = state.plans.find(function (p) { return p.id === planId; });
    var open = plan.installments.filter(function (s) { return s.status !== 'paid'; });
    var opts = open.map(function (s) {
      return '<option value="' + s.id + '" data-amt="' + (s.amount - s.paid_amount) + '">' + esc(s.label) + ' — ' + money(s.amount - s.paid_amount) + ' (due ' + esc(CY.date(s.due_date)) + ')</option>';
    }).join('');
    CY.modal(
      '<h2>Send a payment notice</h2>' +
      '<p class="small muted">Already paid via bank transfer or e-wallet? Tell us here and we\'ll confirm it.</p>' +
      '<form class="stack" id="pay-form">' +
        '<label class="field">Paying for<select class="input" name="installmentId">' + opts + '</select></label>' +
        '<div class="grid-2"><label class="field">Amount<input class="input" name="amount" type="number" min="0.01" step="0.01" required></label>' +
        '<label class="field">Method<select class="input" name="method"><option>GCash</option><option>Maya</option><option>Bank transfer</option><option>Cash</option><option>Other</option></select></label></div>' +
        '<label class="field">Reference / transaction no.<input class="input" name="reference" required maxlength="120"></label>' +
        '<label class="field">Note (optional)<input class="input" name="note" maxlength="500"></label>' +
        '<div class="alert alert-error" hidden></div>' +
        '<div class="modal-actions"><button type="button" class="btn btn-light" data-close>Cancel</button><button class="btn">Submit</button></div>' +
      '</form>',
      function (m, close) {
        var f = m.querySelector('form');
        var sel = f.installmentId;
        var setAmt = function () { f.amount.value = (Number(sel.selectedOptions[0].dataset.amt) / 100).toFixed(2); };
        sel.addEventListener('change', setAmt); setAmt();
        f.addEventListener('submit', async function (e) {
          e.preventDefault();
          var err = f.querySelector('.alert');
          try {
            await api('/payments', { method: 'POST', body: Object.fromEntries(new FormData(f).entries()) });
            close(); CY.toast('Payment notice sent. We\'ll confirm it shortly.'); refresh();
          } catch (ex) { err.textContent = ex.message; err.hidden = false; }
        });
      });
  }

  // --- events
  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    $('login-error').hidden = true;
    open({ ref: e.target.ref.value, code: e.target.code.value });
  });
  $('logout').addEventListener('click', function () { clearCreds(); creds = null; lastSig = ''; showLogin(); });
  $('plans').addEventListener('click', function (e) {
    var b = e.target.closest('[data-pay]');
    if (b) payModal(Number(b.dataset.pay));
  });
  var chatForm = $('chat-form');
  CY.enterToSend(chatForm.body, chatForm);
  chatForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    var body = chatForm.body.value.trim();
    if (!body) return;
    chatForm.body.value = '';
    try { await api('/messages', { method: 'POST', body: { body: body } }); refresh(); }
    catch (ex) { chatForm.body.value = body; CY.toast(ex.message); }
  });

  // --- start: link hash (#ref=..&code=..) > saved credentials > login form
  var h = new URLSearchParams(location.hash.slice(1));
  if (h.get('ref') && h.get('code')) {
    history.replaceState(null, '', location.pathname);
    open({ ref: h.get('ref'), code: h.get('code') });
  } else if (loadCreds()) {
    open(loadCreds());
  } else {
    showLogin();
  }
})();
