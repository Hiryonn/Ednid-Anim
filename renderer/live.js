'use strict';
/* =====================================================================
 *  Ednid Live — canal temps réel entre amis (Écouter ensemble, Regarder
 *  ensemble). Petit client Supabase Realtime « broadcast » sans dépendance :
 *  un salon = un nom secret, partagé seulement avec les amis (via le bouton
 *  « Rejoindre » du launcher / de Midcord).
 *
 *    const room = EdnidLive.room('spoton-listen-ab12', {
 *      onMessage: (event, payload) => …,
 *      onStatus: status => …,            // 'connecting' | 'joined' | 'closed'
 *    });
 *    room.send('state', { … });
 *    room.close();
 * ===================================================================== */
const EdnidLive = (() => {
  const URL_ = 'wss://waldhuqnmvgswzvljzgg.supabase.co/realtime/v1/websocket';
  const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndhbGRodXFubXZnc3d6dmxqemdnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NjYyMzIsImV4cCI6MjExMTU0MjIzMn0.L0Y5Hu1PXWlLUI9dVfbd-evJXAwPPwPQCETVmwhIoOA';

  // Nom de salon sûr à partager : lettres minuscules et chiffres
  function newId(len = 14) {
    const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const b = new Uint8Array(len);
    crypto.getRandomValues(b);
    return [...b].map(x => abc[x % abc.length]).join('');
  }
  const validId = s => /^[a-z0-9]{8,32}$/.test(String(s || ''));

  function room(name, { onMessage = () => {}, onStatus = () => {}, url = URL_ } = {}) {
    const topic = 'realtime:' + name;
    let ws = null, ref = 0, joinRef = null, joined = false, closed = false;
    let hb = null, retry = null, delay = 1000;
    const queue = []; // messages envoyés avant d'être connecté (on garde les plus récents)

    const raw = msg => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
    function connect() {
      if (closed) return;
      onStatus('connecting');
      try { ws = new WebSocket(`${url}?apikey=${KEY}&vsn=1.0.0`); } catch { return again(); }
      ws.onopen = () => {
        delay = 1000;
        joinRef = String(++ref);
        raw({ topic, event: 'phx_join', join_ref: joinRef, ref: joinRef, payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: false } } });
        clearInterval(hb);
        hb = setInterval(() => raw({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) }), 25000);
      };
      ws.onmessage = e => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.topic !== topic) return;
        if (m.event === 'phx_reply' && m.ref === joinRef) {
          if (m.payload && m.payload.status === 'ok') {
            joined = true;
            onStatus('joined');
            while (queue.length) { const q = queue.shift(); send(q.event, q.payload); }
          } else again();
        } else if (m.event === 'broadcast' && m.payload) {
          try { onMessage(m.payload.event, m.payload.payload || {}); } catch (err) { console.warn('EdnidLive', err); }
        } else if (m.event === 'phx_error' || m.event === 'phx_close') {
          again();
        }
      };
      ws.onclose = () => again();
      ws.onerror = () => { /* onclose suit */ };
    }
    function again() {
      joined = false;
      clearInterval(hb);
      if (ws) { ws.onclose = ws.onmessage = ws.onerror = null; try { ws.close(); } catch { /* */ } ws = null; }
      if (closed || retry) return;
      onStatus('connecting');
      retry = setTimeout(() => { retry = null; connect(); }, delay);
      delay = Math.min(delay * 2, 15000);
    }
    function send(event, payload) {
      if (closed) return;
      if (!joined) {
        const i = queue.findIndex(q => q.event === event);
        if (i >= 0) queue.splice(i, 1);
        queue.push({ event, payload });
        if (queue.length > 10) queue.shift();
        return;
      }
      raw({ topic, event: 'broadcast', ref: String(++ref), join_ref: joinRef, payload: { type: 'broadcast', event, payload } });
    }
    function close() {
      if (closed) return;
      if (joined) raw({ topic, event: 'phx_leave', ref: String(++ref), join_ref: joinRef, payload: {} });
      closed = true;
      clearTimeout(retry);
      clearInterval(hb);
      setTimeout(() => { try { ws && ws.close(); } catch { /* */ } }, 50);
      onStatus('closed');
    }
    connect();
    return { send, close, get joined() { return joined; } };
  }

  return { room, newId, validId };
})();
if (typeof module !== 'undefined') module.exports = EdnidLive;
