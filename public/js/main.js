(function () {
  document.getElementById('year').textContent = new Date().getFullYear();

  // Mobile nav
  var toggle = document.querySelector('.nav-toggle');
  var links = document.querySelector('.nav-links');
  toggle.addEventListener('click', function () {
    var open = links.classList.toggle('open');
    toggle.setAttribute('aria-expanded', open);
  });
  links.addEventListener('click', function (e) {
    if (e.target.tagName === 'A') { links.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); }
  });

  // Nav shadow on scroll
  var nav = document.querySelector('.nav');
  var onScroll = function () { nav.classList.toggle('scrolled', window.scrollY > 10); };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Reveal on scroll
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
  } else {
    document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('in'); });
  }

  // Inquiry success pop-up
  var dialog = document.getElementById('inquiry-success');
  function openSuccess() {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', ''); // very old browsers
    document.body.classList.add('modal-open');
  }
  function closeSuccess() {
    dialog.classList.add('closing');
    setTimeout(function () {
      dialog.classList.remove('closing');
      if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
    }, 180);
  }
  dialog.addEventListener('close', function () { document.body.classList.remove('modal-open'); });
  dialog.addEventListener('cancel', function (e) { e.preventDefault(); closeSuccess(); }); // Esc
  dialog.addEventListener('click', function (e) {
    if (e.target === dialog || e.target.closest('[data-close]')) return closeSuccess(); // backdrop or close buttons
    var copy = e.target.closest('[data-copy]');
    if (!copy) return;
    var text = document.getElementById(copy.dataset.copy).textContent;
    var done = function () {
      copy.textContent = 'Copied';
      copy.classList.add('done');
      setTimeout(function () { copy.textContent = 'Copy'; copy.classList.remove('done'); }, 1500);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () {});
  });

  // Inquiry form
  var form = document.getElementById('inquiry-form');
  var errorEl = form.querySelector('.form-error');
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    errorEl.hidden = true;
    var data = Object.fromEntries(new FormData(form).entries());
    if (!data.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim()) || data.message.trim().length < 10) {
      errorEl.textContent = 'Please enter your name, a valid email, and a project description of at least 10 characters.';
      errorEl.hidden = false;
      return;
    }
    var btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" aria-hidden="true"></span>Sending…';
    btn.setAttribute('aria-busy', 'true');
    try {
      var res = await fetch('/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      var out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Something went wrong.');
      document.getElementById('s-ref').textContent = out.ref;
      document.getElementById('s-code').textContent = out.accessCode;
      document.getElementById('s-portal').href = '/portal#ref=' + encodeURIComponent(out.ref) + '&code=' + encodeURIComponent(out.accessCode);
      try { localStorage.setItem('cyn_portal', JSON.stringify({ ref: out.ref, code: out.accessCode })); } catch (err) {}
      form.reset();
      btn.disabled = false;
      btn.textContent = 'Send inquiry';
      btn.removeAttribute('aria-busy');
      openSuccess();
    } catch (err) {
      errorEl.textContent = err.message || 'Could not send your inquiry. Please try again.';
      errorEl.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Send inquiry';
      btn.removeAttribute('aria-busy');
    }
  });
})();
