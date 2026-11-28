// Payment receipt page: /receipt?id=<paymentId>          (client, uses the portal sign-in saved in this browser)
//                       /receipt?id=<paymentId>&admin=1  (admin, uses the admin session cookie)
(function () {
  var esc = CY.esc, money = CY.money;
  var params = new URLSearchParams(location.search);
  var id = Number(params.get('id'));
  var isAdmin = params.get('admin') === '1';
  var root = document.getElementById('root');

  function state(title, text, link) {
    root.innerHTML = '<div class="state"><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' +
      (link ? '<p><a class="btn" href="' + link.href + '">' + esc(link.label) + '</a></p>' : '') + '</div>';
  }

  /* ---------- formatting */
  function parse(s) { return s ? new Date(String(s).replace(' ', 'T')) : null; }
  function longDate(s) {
    var d = parse(s);
    return d ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '—';
  }
  function dateTime(s) {
    var d = parse(s);
    return d ? longDate(s) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '—';
  }

  var ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  var TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  function under1000(n) {
    var out = [];
    if (n >= 100) { out.push(ONES[Math.floor(n / 100)] + ' hundred'); n %= 100; }
    if (n >= 20) { out.push(TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '')); }
    else if (n > 0) { out.push(ONES[n]); }
    return out.join(' ');
  }
  function words(n) {
    if (n === 0) return 'zero';
    var scales = ['', ' thousand', ' million', ' billion'], parts = [], i = 0;
    while (n > 0 && i < scales.length) {
      var chunk = n % 1000;
      if (chunk) parts.unshift(under1000(chunk) + scales[i]);
      n = Math.floor(n / 1000); i++;
    }
    return parts.join(' ');
  }
  var CURRENCY_NAMES = { PHP: ['peso', 'pesos'], USD: ['US dollar', 'US dollars'], EUR: ['euro', 'euros'],
    GBP: ['pound sterling', 'pounds sterling'], AUD: ['Australian dollar', 'Australian dollars'], SGD: ['Singapore dollar', 'Singapore dollars'] };
  function amountInWords(cents, currency) {
    var whole = Math.floor(cents / 100), frac = cents % 100;
    var name = CURRENCY_NAMES[currency] || [currency, currency];
    return words(whole) + ' ' + (whole === 1 ? name[0] : name[1]) + ' and ' + String(frac).padStart(2, '0') + '/100 only';
  }

  /* ---------- render */
  function render(r) {
    CY.setCurrency(r.currency);
    document.title = r.number + ' · Payment Receipt · ' + r.company.name;
    document.getElementById('toolbar-title').textContent = 'Receipt ' + r.number;

    var c = r.company, cl = r.client, pj = r.project, it = r.item, pay = r.payment, t = r.totals;
    var companyLines = [
      c.address && esc(c.address),
      [c.phone, c.email].filter(Boolean).map(esc).join(' · '),
      c.website && esc(c.website),
      c.tin && 'TIN: ' + esc(c.tin),
    ].filter(Boolean);
    var planText = pj.plan_type === 'full' ? 'Full payment' : pj.months + '-month installment plan';
    var partial = it.amount_due && pay.amount < it.amount_due;

    root.innerHTML =
      '<article class="sheet">' +
        '<div class="accent"></div>' +
        '<header class="top">' +
          '<div class="brand"><img src="/img/logo-full.svg" alt="' + esc(c.name) + '">' +
            (companyLines.length ? '<div class="company"><b>' + esc(c.name) + '</b><br>' + companyLines.join('<br>') + '</div>' : '') +
          '</div>' +
          '<div class="doc"><h1>PAYMENT RECEIPT</h1><table>' +
            '<tr><td>Receipt no.</td><td class="mono">' + esc(r.number) + '</td></tr>' +
            '<tr><td>Date issued</td><td>' + esc(longDate(r.issued_at)) + '</td></tr>' +
            '<tr><td>Project ref.</td><td class="mono">' + esc(cl.ref) + '</td></tr>' +
          '</table></div>' +
        '</header>' +

        '<section class="parties">' +
          '<div><div class="label">Received from</div><div class="name">' + esc(cl.name) + '</div>' +
            (cl.company ? '<p>' + esc(cl.company) + '</p>' : '') +
            '<p>' + esc(cl.email) + '</p>' + (cl.phone ? '<p>' + esc(cl.phone) + '</p>' : '') + '</div>' +
          '<div><div class="label">Project</div><div class="name">' + esc(pj.name) + '</div>' +
            '<p>' + esc(planText) + '</p><p>Contract total: ' + money(pj.total) + '</p></div>' +
        '</section>' +

        '<table class="items"><thead><tr><th>Description</th><th>Due date</th><th class="r">Amount due</th><th class="r">Amount paid</th></tr></thead><tbody>' +
          '<tr><td><div class="desc">' + esc(it.label) + '</div><div class="sub">' + esc(pj.name) + (partial ? ' · partial payment' : '') + '</div></td>' +
          '<td>' + esc(it.due_date ? longDate(it.due_date) : '—') + '</td>' +
          '<td class="r">' + (it.amount_due ? money(it.amount_due) : '—') + '</td>' +
          '<td class="r"><b>' + money(pay.amount) + '</b></td></tr>' +
        '</tbody></table>' +

        '<section class="lower">' +
          '<div class="details">' +
            '<div class="label">Payment details</div>' +
            '<dl>' +
              '<dt>Payment method</dt><dd>' + esc(pay.method || '—') + '</dd>' +
              '<dt>Reference no.</dt><dd class="mono">' + esc(pay.reference || '—') + '</dd>' +
              '<dt>Payment date</dt><dd>' + esc(dateTime(r.paid_at)) + '</dd>' +
              '<dt>Confirmed</dt><dd>' + esc(dateTime(r.issued_at)) + '</dd>' +
              (pay.note ? '<dt>Note</dt><dd style="font-weight:400">' + esc(pay.note) + '</dd>' : '') +
            '</dl>' +
            '<div class="words">Amount in words<b>' + esc(amountInWords(pay.amount, r.currency)) + '</b></div>' +
          '</div>' +
          '<div class="totals">' +
            '<div class="row grand"><span>Amount received</span><span>' + money(pay.amount) + '</span></div>' +
            '<div class="row"><span>Contract total</span><span>' + money(pj.total) + '</span></div>' +
            '<div class="row"><span>Total paid to date</span><span>' + money(t.paid_to_date) + '</span></div>' +
            '<div class="row balance"><span>Remaining balance</span><span>' + money(t.balance) + '</span></div>' +
          '</div>' +
        '</section>' +

        '<div class="stamp">' + (t.balance === 0 ? 'FULLY PAID' : 'PAID') + '<small>' + esc(longDate(r.issued_at)) + '</small></div>' +

        '<footer class="bottom">' +
          '<div><div class="thanks">Thank you for your payment.</div>' +
            'Questions about this receipt? Message us through your client portal' + (c.email ? ' or email ' + esc(c.email) : '') + '.</div>' +
          '<div style="text-align:right;max-width:75mm">This is a system-generated acknowledgement of payment and is valid without a signature.</div>' +
        '</footer>' +
      '</article>';
  }

  /* ---------- loading skeleton: an empty receipt sheet */
  function skeleton() {
    var l = function (w, h, extra) {
      return '<div class="sk sk-line" style="width:' + w + (h ? ';height:' + h + 'px' : '') + (extra ? ';' + extra : '') + '"></div>';
    };
    root.innerHTML =
      '<article class="sheet loading" aria-busy="true"><span class="sr-only" role="status">Loading receipt…</span>' +
        '<div class="accent"></div>' +
        '<header class="top"><div>' + l('190px', 46) + l('120px') + l('170px') + '</div>' +
          '<div style="display:flex;flex-direction:column;align-items:flex-end">' + l('230px', 24, 'margin-bottom:16px') + l('180px') + l('160px') + l('140px') + '</div></header>' +
        '<section class="parties"><div>' + l('90px', 10) + l('170px', 18) + l('130px') + '</div><div>' + l('70px', 10) + l('200px', 18) + l('150px') + '</div></section>' +
        l('100%', 38, 'border-radius:0') + l('100%', 50, 'margin-top:0;opacity:.55') +
        '<section class="lower"><div>' + l('110px', 10) + l('70%') + l('62%') + l('75%') + l('100%', 54, 'margin-top:18px') + '</div>' +
          '<div>' + l('100%', 56) + l('100%', 30) + l('100%', 30) + l('100%', 30) + '</div></section>' +
      '</article>';
  }

  /* ---------- load */
  async function load() {
    skeleton();
    if (!id) return state('Receipt not found', 'This link is missing the receipt number.');
    var url, headers = {};
    if (isAdmin) {
      url = '/api/admin/payments/' + id + '/receipt';
      document.getElementById('back').href = '/admin#payments';
    } else {
      var creds = null;
      try { creds = JSON.parse(localStorage.getItem('cyn_portal') || 'null'); } catch (e) { /* ignore */ }
      if (!creds) return state('Please sign in', 'Sign in to your client portal to view your receipts.', { href: '/portal', label: 'Go to client portal' });
      url = '/api/portal/' + encodeURIComponent(creds.ref) + '/receipts/' + id;
      headers['X-Access-Code'] = creds.code;
    }
    var res = await fetch(url, { headers: headers });
    var data = await res.json().catch(function () { return {}; });
    if (res.status === 401) {
      return isAdmin
        ? state('Please sign in', 'Your admin session has ended.', { href: '/admin/login', label: 'Admin sign in' })
        : state('Please sign in', 'Sign in to your client portal to view your receipts.', { href: '/portal', label: 'Go to client portal' });
    }
    if (!res.ok) return state('Receipt not available', data.error || 'Something went wrong. Please try again.');
    document.getElementById('toolbar').hidden = false;
    render(data);
  }

  document.getElementById('print').addEventListener('click', function () { window.print(); });
  load().catch(function () { state('Could not load receipt', 'Please check your connection and try again.'); });
})();
