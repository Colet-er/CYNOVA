// Anonymous visitor tracking for the admin dashboard.
(function () {
  var id = '';
  try {
    id = localStorage.getItem('cyn_vid');
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
      localStorage.setItem('cyn_vid', id);
    }
  } catch (e) { id = ''; }
  try {
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: location.pathname, visitorId: id, referrer: document.referrer }),
      keepalive: true,
    });
  } catch (e) { /* tracking is best effort */ }
})();
