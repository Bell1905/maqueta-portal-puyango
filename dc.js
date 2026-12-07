/* Mini motor para mostrar la maqueta fuera del lienzo de diseño.
   Interpreta {{ huecos }}, <sc-for>, <sc-if>, <dc-import> y eventos onX. */
(function () {
  var SVG = 'http://www.w3.org/2000/svg';
  var defs = {};          // nombre -> { tpl, cls, defaults }
  var insts = {};         // ruta -> instancia
  var used = {};
  var root = null, rootName = null, pending = false, mounted = [];

  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (u, cb) {
    var p = typeof u === 'function' ? u(this.state, this.props) : u;
    this.state = Object.assign({}, this.state, p);
    schedule(); if (cb) setTimeout(cb, 0);
  };
  DCLogic.prototype.forceUpdate = function () { schedule(); };
  window.DCLogic = DCLogic;

  function lit(p) {
    if (p === 'true') return true; if (p === 'false') return false;
    if (p === 'null') return null; if (p === 'undefined') return undefined;
    if (/^-?\d+(\.\d+)?$/.test(p)) return Number(p);
    if (/^(['"]).*\1$/.test(p)) return p.slice(1, -1);
    return lit;
  }
  function get(path, scope) {
    path = path.trim();
    var l = lit(path); if (l !== lit) return l;
    var parts = path.split('.'), v = scope[parts[0]];
    for (var i = 1; i < parts.length && v != null; i++) v = v[parts[i]];
    return v;
  }
  var WHOLE = /^\s*\{\{([^}]*)\}\}\s*$/, ANY = /\{\{([^}]*)\}\}/g;
  function interp(s, scope) {
    return s.replace(ANY, function (_, p) { var v = get(p, scope); return v == null || v === false ? '' : String(v); });
  }
  function camel(s) { return s.replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); }); }

  // ---- render a template into virtual nodes ----
  function renderNodes(nodes, scope, path, out, svg) {
    for (var i = 0; i < nodes.length; i++) renderNode(nodes[i], scope, path + '.' + i, out, svg);
    return out;
  }
  function renderNode(n, scope, path, out, svg) {
    if (typeof n === 'string') {
      if (n.indexOf('{{') < 0) { out.push(n); return; }
      out.push(interp(n, scope)); return;
    }
    var tag = n[0], a = n[1], kids = n[2], lt = tag.toLowerCase();
    if (lt === 'sc-for') {
      var m = WHOLE.exec(a.list || ''), list = m ? get(m[1], scope) : null, as = a.as || 'item';
      (list || []).forEach(function (it, k) {
        var s = Object.create(scope); s[as] = it; s.$index = k;
        renderNodes(kids, s, path + '[' + k + ']', out, svg);
      });
      return;
    }
    if (lt === 'sc-if') {
      var m2 = WHOLE.exec(a.value || ''), v = m2 ? get(m2[1], scope) : a.value;
      if (v) renderNodes(kids, scope, path, out, svg);
      return;
    }
    if (lt === 'dc-import') {
      var props = {};
      for (var k in a) {
        if (k === 'name' || k.indexOf('hint-') === 0) continue;
        var mm = WHOLE.exec(a[k]); props[camel(k)] = mm ? get(mm[1], scope) : interp(a[k], scope);
      }
      renderComp(a.name, props, path, out);
      return;
    }
    var isSvg = svg || lt === 'svg';
    var vn = { t: tag, a: {}, on: {}, c: [], svg: isSvg };
    for (var name in a) {
      if (name.indexOf('hint-') === 0) continue;
      var val = a[name], w = WHOLE.exec(val);
      if (w) {
        var raw = get(w[1], scope);
        if (/^on[a-z]/i.test(name) && name.length > 2) { if (typeof raw === 'function') vn.on[name.slice(2).toLowerCase()] = raw; continue; }
        if (raw == null || raw === false) continue;
        vn.a[name] = raw === true ? '' : String(raw);
      } else vn.a[name] = val.indexOf('{{') >= 0 ? interp(val, scope) : val;
    }
    renderNodes(kids, scope, path, vn.c, isSvg && lt !== 'foreignobject');
    out.push(vn);
  }
  function renderComp(name, props, path, out) {
    var d = defs[name]; if (!d) return;
    var inst = insts[path];
    var p = Object.assign({}, d.defaults, props);
    if (!inst) { inst = new d.cls(p); inst.props = p; insts[path] = inst; mounted.push(inst); }
    else inst.props = p;
    used[path] = true;
    var vals = inst.renderVals ? inst.renderVals() : {};
    renderNodes(d.tpl, Object.assign({}, vals), path, out, false);
  }

  // ---- patch the real DOM ----
  function make(vn) {
    if (typeof vn === 'string') return document.createTextNode(vn);
    var el = vn.svg ? document.createElementNS(SVG, vn.t) : document.createElement(vn.t);
    update(el, vn); return el;
  }
  function update(el, vn) {
    var old = el.__a || {};
    for (var k in old) if (!(k in vn.a)) el.removeAttribute(k);
    for (var k2 in vn.a) if (old[k2] !== vn.a[k2]) {
      try { el.setAttribute(k2, vn.a[k2]); } catch (e) {}
      if (k2 === 'value' && 'value' in el) el.value = vn.a[k2];
    }
    el.__a = vn.a;
    el.__on = vn.on; el.__l = el.__l || {};
    for (var ev in vn.on) if (!el.__l[ev]) {
      el.__l[ev] = true;
      (function (type) { el.addEventListener(type, function (e) { var f = el.__on && el.__on[type]; if (f) f(e); }); })(ev);
    }
    patchKids(el, vn.c);
  }
  function same(dom, vn) {
    if (typeof vn === 'string') return dom.nodeType === 3;
    return dom.nodeType === 1 && dom.tagName.toLowerCase() === vn.t.toLowerCase() && !!vn.svg === (dom.namespaceURI === SVG);
  }
  function patchKids(parent, vkids) {
    var doms = Array.prototype.slice.call(parent.childNodes);
    for (var i = 0; i < vkids.length; i++) {
      var vn = vkids[i], d = doms[i];
      if (d && same(d, vn)) {
        if (typeof vn === 'string') { if (d.nodeValue !== vn) d.nodeValue = vn; }
        else update(d, vn);
      } else {
        var n = make(vn);
        if (d) parent.replaceChild(n, d); else parent.appendChild(n);
      }
    }
    for (var j = vkids.length; j < doms.length; j++) parent.removeChild(doms[j]);
  }

  function draw() {
    pending = false; used = {}; mounted = [];
    var out = [];
    renderComp(rootName, {}, 'root', out);
    for (var p in insts) if (!used[p]) delete insts[p];
    patchKids(root, out);
    var m = mounted; mounted = [];
    m.forEach(function (inst) { if (inst.componentDidMount) setTimeout(function () { inst.componentDidMount(); }, 0); });
  }
  function schedule() { if (!pending) { pending = true; requestAnimationFrame(draw); } }

  window.DC = {
    define: function (name, tplId, cls, defaults) {
      defs[name] = { tpl: JSON.parse(document.getElementById(tplId).textContent), cls: cls, defaults: defaults || {} };
    },
    mount: function (name, el) {
      rootName = name; root = el;
      var q = new URLSearchParams(location.search), d = defs[name].defaults;
      q.forEach(function (v, k) { d[k] = v; });
      draw();
      if (location.hash) setTimeout(function () { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }, 120);
    }
  };
})();
