// The waiting worker only activates on behalf of the sole open app window.
/* global self, URL */
self.addEventListener('message', (event) => {
  const reply = event.ports[0];
  if (event.data?.type !== 'MARUTI_ACTIVATE_UPDATE' || !reply) return;

  event.waitUntil((async () => {
    const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .filter((client) => new URL(client.url).origin === self.location.origin);
    if (windows.length !== 1 || windows[0].id !== event.source?.id) {
      reply.postMessage('other-windows');
      return;
    }
    await self.skipWaiting();
  })().catch(() => reply.postMessage('failed')));
});
