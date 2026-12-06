/* Cerebr widget: live onchain verdict of a Cerebr circuit on X Layer. No dependencies.
 * <script src="https://cerebr.xyz/embed/cerebr-widget.js" data-circuit="8" data-inputs="11001" data-theme="dark"></script>
 * Optional: data-labels="No-Go,Go" (names for output 0 and 1), data-rpc, data-circuits, data-refresh (seconds, >= 15).
 * Bits are in pin order, pin 0 first. Reads with eth_call only; never asks for a wallet. */
(function (root) {
  'use strict';
  var SEL_EVAL = '934d06ea'; // eval(uint256,bytes)
  var SEL_INFO = '084d60f1'; // circuitInfo(uint256)
  var RPC = 'https://rpc.xlayer.tech';
  var CIRCUITS = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF';
  var APP = 'https://cerebr.xyz/#models/';
  var LABELS = { '8': ['No-Go', 'Go'] };

  function word(hex) { return ('0'.repeat(64) + hex).slice(-64); }
  function u256(n) { return word(BigInt(n).toString(16)); }

  function packBits(bits) {
    var bytes = [];
    for (var i = 0; i < bits.length; i++) {
      if (bytes.length <= i >> 3) bytes.push(0);
      if (bits.charAt(i) === '1') bytes[i >> 3] |= 1 << (i & 7);
    }
    if (!bytes.length) bytes.push(0);
    return bytes.map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  function unpackBits(hex, n) {
    var out = '';
    for (var i = 0; i < n; i++) {
      var k = (i >> 3) * 2;
      var b = k < hex.length ? parseInt(hex.substr(k, 2), 16) : 0;
      out += (b >> (i & 7)) & 1;
    }
    return out;
  }

  function encodeEval(id, bits) {
    var data = packBits(bits);
    var padded = data + '0'.repeat((64 - (data.length % 64)) % 64);
    return '0x' + SEL_EVAL + u256(id) + u256(64) + u256(data.length / 2) + padded;
  }

  function encodeInfo(id) { return '0x' + SEL_INFO + u256(id); }

  function strip(ret) {
    if (typeof ret !== 'string' || !/^0x[0-9a-fA-F]*$/.test(ret)) throw new Error('bad RPC result');
    return ret.slice(2);
  }

  function decodeBytes(ret) {
    var h = strip(ret);
    var off = parseInt(h.substr(0, 64), 16) * 2;
    var len = parseInt(h.substr(off, 64), 16);
    if (!(off >= 64) || !(len >= 0) || off + 64 + len * 2 > h.length) throw new Error('bad bytes');
    return h.substr(off + 64, len * 2);
  }

  function decodeInfo(ret) {
    var h = strip(ret);
    if (h.length < 256) throw new Error('bad circuitInfo');
    var w = [0, 1, 2, 3].map(function (i) { return parseInt(h.substr(i * 64, 64), 16); });
    return { nIn: w[0], nOut: w[1], nState: w[2], gateCount: w[3] };
  }

  function call(rpc, to, data) {
    return fetch(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: to, data: data }, 'latest'] })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.error) throw new Error(j.error.message ? String(j.error.message).slice(0, 80) : 'call reverted');
      return j.result;
    });
  }

  function el(tag, style, text) {
    var e = document.createElement(tag);
    if (style) e.setAttribute('style', style);
    if (text != null) e.textContent = String(text);
    return e;
  }

  function check(d) {
    d = d || {};
    var o = {
      circuit: String(d.circuit || ''),
      inputs: String(d.inputs || '').replace(/[\s,]/g, ''),
      theme: d.theme === 'light' ? 'light' : 'dark',
      rpc: String(d.rpc || RPC),
      circuits: String(d.circuits || CIRCUITS),
      labels: d.labels ? String(d.labels).split(',').slice(0, 2).map(function (x) { return x.trim().slice(0, 32); }) : null,
      refresh: Number(d.refresh) || 0
    };
    if (!/^[1-9][0-9]{0,77}$/.test(o.circuit)) throw new Error('data-circuit must be a circuit id');
    if (!/^[01]{0,2048}$/.test(o.inputs)) throw new Error('data-inputs must be 0s and 1s');
    if (!/^0x[0-9a-fA-F]{40}$/.test(o.circuits)) throw new Error('bad data-circuits');
    if (!/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(o.rpc)) throw new Error('data-rpc must be https');
    if (!o.labels || o.labels.length < 2) o.labels = LABELS[o.circuit] || null;
    return o;
  }

  function mount(host, raw) {
    var o = check(raw);
    var dark = o.theme === 'dark';
    var fg = dark ? '#e8eaf0' : '#14161c', mute = dark ? '#8a90a2' : '#5b6170', acc = '#7c5cff';
    var shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    var card = el('div', 'font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;display:inline-block;min-width:220px;max-width:340px;padding:12px 14px;border-radius:12px;border:1px solid ' + (dark ? '#2a2e3a' : '#dde0e8') + ';background:' + (dark ? '#12141b' : '#fff') + ';color:' + fg);
    var head = el('div', 'color:' + mute + ';font-size:11px;text-transform:uppercase;letter-spacing:.06em', 'Cerebr circuit #' + o.circuit);
    var verdict = el('div', 'font-size:22px;font-weight:700;margin:4px 0;color:' + acc, '...');
    var detail = el('div', 'color:' + mute + ';font-size:12px', 'inputs ' + (o.inputs || '0') + ' (pin 0 first)');
    var link = el('a', 'color:' + mute + ';font-size:11px;text-decoration:underline', 'Live onchain on X Layer');
    link.href = APP + o.circuit;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    card.appendChild(head); card.appendChild(verdict); card.appendChild(detail); card.appendChild(link);
    shadow.appendChild(card);

    function load() {
      return call(o.rpc, o.circuits, encodeInfo(o.circuit)).then(function (r) {
        var info = decodeInfo(r);
        if (info.nState > 0) throw new Error('circuit has latches');
        if (o.inputs.length > info.nIn) throw new Error('too many input bits');
        return call(o.rpc, o.circuits, encodeEval(o.circuit, o.inputs)).then(function (out) {
          var bits = unpackBits(decodeBytes(out), info.nOut);
          verdict.textContent = info.nOut === 1 && o.labels ? o.labels[+bits] + ' (' + bits + ')' : bits;
          detail.textContent = 'inputs ' + (o.inputs || '0') + ' (pin 0 first), ' + info.gateCount + ' gates';
        });
      }).catch(function (e) {
        verdict.textContent = 'Unavailable';
        detail.textContent = String((e && e.message) || e).slice(0, 80);
      });
    }
    load();
    if (o.refresh >= 15) setInterval(load, o.refresh * 1000);
    return { reload: load };
  }

  function auto() {
    var list = document.querySelectorAll('script[data-circuit]');
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (s.getAttribute('data-cerebr-mounted')) continue;
      s.setAttribute('data-cerebr-mounted', '1');
      var host = document.createElement('span');
      host.className = 'cerebr-widget';
      s.parentNode.insertBefore(host, s.nextSibling);
      try { mount(host, s.dataset); } catch (e) { host.textContent = 'Cerebr widget: ' + e.message; }
    }
  }

  root.CerebrWidget = { encodeEval: encodeEval, encodeInfo: encodeInfo, decodeBytes: decodeBytes, decodeInfo: decodeInfo, packBits: packBits, unpackBits: unpackBits, mount: mount, options: check };
  if (typeof document !== 'undefined' && document.querySelectorAll) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto);
    else auto();
  }
})(typeof window !== 'undefined' ? window : this);
