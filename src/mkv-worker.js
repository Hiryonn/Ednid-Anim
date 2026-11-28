// Analyse des .mkv hors du processus principal (lecture disque potentiellement longue).
'use strict';
const { parentPort } = require('worker_threads');
const { probe, extractSubs } = require('./mkv');

parentPort.on('message', ({ id, op, file }) => {
  try {
    const result = op === 'probe' ? probe(file) : extractSubs(file, p => parentPort.postMessage({ id, progress: p }));
    parentPort.postMessage({ id, result });
  } catch (err) {
    parentPort.postMessage({ id, error: err.message || String(err) });
  }
});
