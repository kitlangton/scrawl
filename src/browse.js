// Scrawl's browser page script (scrawl browse). The helper's WKWebView injects it into every
// page's main frame. It only reports: what was clicked or drawn on while recording, and the
// element or region picked in the Element and Region modes. It must never break the page:
// every handler is wrapped, its UI lives in a closed shadow root, and outside the pick modes and
// the pen it leaves the page's own events alone. When something here fails, it stays quiet.
// The element picker, region, pen and React lookup follow herdr-gpui's annotate.js, which
// follows Scrawl's sdk.js.
(function () {
  "use strict";
  if (window.__scrawlBrowse) return;
  var safe = function (fn) {
    return function () {
      try { return fn.apply(this, arguments); } catch (_) { return undefined; }
    };
  };
  var post = function (message) {
    try { window.webkit.messageHandlers.scrawl.postMessage(JSON.stringify(message)); } catch (_) {}
  };
  var now = function () { return Date.now(); };

  var host = document.createElement("div");
  host.setAttribute("data-scrawl-overlay", "");
  host.style.cssText =
    "position:fixed;inset:0;z-index:2147483647;pointer-events:none;margin:0;padding:0;border:0;background:none";
  var root = host.attachShadow({ mode: "closed" });
  // A constant skeleton: page text only ever goes in through textContent.
  root.innerHTML =
    "<style>" +
    ".box{position:fixed;border:2px solid #0d99ff;background:rgba(13,153,255,.08);border-radius:2px;display:none;box-sizing:border-box}" +
    ".box.region{border-style:dashed;background:rgba(13,153,255,.12)}" +
    ".label{position:fixed;background:#0d99ff;color:#fff;font:11px/16px -apple-system,system-ui,sans-serif;padding:0 6px;border-radius:3px;display:none;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis}" +
    ".mark{position:fixed;border:2px dashed #f59e0b;border-radius:2px;box-sizing:border-box}" +
    ".pin{position:fixed;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:#f59e0b;color:#111;font:bold 11px/18px -apple-system,system-ui,sans-serif;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.4)}" +
    "@keyframes scrawl-pop{from{transform:scale(.2);opacity:0}to{transform:scale(1);opacity:1}}" +
    "@keyframes scrawl-fade{from{opacity:0}to{opacity:1}}" +
    "@media (prefers-reduced-motion:no-preference){.pin.new{animation:scrawl-pop .26s cubic-bezier(.2,1.5,.4,1)}.mark.new{animation:scrawl-fade .22s ease-out}}" +
    ".ink{position:fixed;left:0;top:0;pointer-events:none}" +
    "</style><div class=marks></div><div class=box></div><div class=label></div><canvas class=ink></canvas>";
  var box = root.querySelector(".box");
  var label = root.querySelector(".label");
  var marks = root.querySelector(".marks");
  var ink = root.querySelector(".ink");
  var inkContext = ink.getContext("2d");
  var attach = function () {
    if (!host.isConnected && document.documentElement) document.documentElement.appendChild(host);
  };
  attach();
  // Pages that replace <html>'s children (some routers do) would drop the overlay.
  setInterval(safe(attach), 2000);

  var ownsNode = function (node) { return node === host || host.contains(node); };

  // A path of tag:nth-of-type steps from <body>, or from the nearest element with a unique id.
  var selectorOf = function (element) {
    var steps = [];
    for (var node = element; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id && window.CSS && CSS.escape) {
        var byId = "#" + CSS.escape(node.id);
        try {
          if (document.querySelectorAll(byId).length === 1) { steps.unshift(byId); break; }
        } catch (_) {}
      }
      var tag = node.tagName.toLowerCase();
      if (node === document.body) { steps.unshift("body"); break; }
      var index = 1;
      for (var sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.tagName === node.tagName) index += 1;
      }
      steps.unshift(tag + ":nth-of-type(" + index + ")");
    }
    return steps.join(" > ");
  };
  var textOf = function (element, limit) {
    return String(element.innerText || element.textContent || "").replace(/\s+/g, " ").trim().slice(0, limit);
  };
  // The words most likely written literally in the source: the element's own text nodes, else
  // its label, placeholder or title.
  var literalOf = function (element) {
    var own = "";
    for (var child = element.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) own += child.nodeValue;
    }
    own = own.replace(/\s+/g, " ").trim();
    if (own.length >= 3) return own.slice(0, 100);
    var attr = element.getAttribute("aria-label") || element.getAttribute("placeholder") || element.getAttribute("title") || element.getAttribute("alt");
    if (attr && attr.trim().length >= 3) return attr.trim().slice(0, 100);
    var text = textOf(element, 101);
    return text.length >= 3 && text.length <= 100 ? text : undefined;
  };
  var visible = function (rect) {
    var left = Math.max(0, rect.left), top = Math.max(0, rect.top);
    var right = Math.min(window.innerWidth, rect.right), bottom = Math.min(window.innerHeight, rect.bottom);
    if (right - left < 1 || bottom - top < 1) return null;
    return { x: left, y: top, width: right - left, height: bottom - top };
  };
  var elementAt = function (x, y) {
    var element = document.elementFromPoint(x, y);
    return element && !ownsNode(element) ? element : null;
  };
  var place = function (node, left, top, width, height) {
    node.style.left = left + "px";
    node.style.top = top + "px";
    if (width !== undefined) node.style.width = width + "px";
    if (height !== undefined) node.style.height = height + "px";
  };

  // What drew an element. Dev builds say directly (a source locator attribute, React's debug
  // source or stack, Vue's __file, Svelte's meta). Built sites with source maps don't, so this
  // also hands the app each component's function text and stack frames as page script
  // positions; the app finds them in the page's scripts and maps them through the scripts' own
  // source maps.
  var ignoredSource = /\/node_modules\/|\/\.vite\/deps\/|react-dom|jsx-dev-runtime|jsx-runtime|scheduler/;
  var stackFrames = function (stack) {
    var frames = [];
    String(stack || "").split("\n").forEach(function (line) {
      var match = line.match(/((?:https?|file):\/\/[^\s()]+?):(\d+):(\d+)\)?\s*$/);
      if (match && !ignoredSource.test(match[1]) && frames.length < 3) frames.push(match[1] + ":" + match[2] + ":" + match[3]);
    });
    return frames;
  };
  var shortSource = function (file, lineNumber) {
    try {
      return decodeURIComponent(new URL(file, location.href).pathname).replace(/^\/(@fs)?/, "").replace(/^\//, "") + (lineNumber ? ":" + lineNumber : "");
    } catch (_) { return undefined; }
  };
  var located = function (element) {
    var data = element.dataset || {};
    if (data.sourceLoc) return { source: data.sourceLoc.replace(/^(.*:\d+):\d+$/, "$1") };
    if (data.inspectorRelativePath) return { source: data.inspectorRelativePath + (data.inspectorLine ? ":" + data.inspectorLine : "") };
    if (data.sentrySourceFile) return { component: data.sentryComponent, source: data.sentrySourceFile };
    if (element.__svelte_meta && element.__svelte_meta.loc) {
      var loc = element.__svelte_meta.loc;
      return { source: shortSource(loc.file, loc.line) };
    }
    return null;
  };
  var fiberOf = function (element) {
    for (var key in element) {
      if (key.indexOf("__reactFiber$") === 0 || key.indexOf("__reactInternalInstance$") === 0) return element[key];
    }
    return null;
  };
  var fnText = function (fn) {
    try { var text = Function.prototype.toString.call(fn); return text.length >= 24 ? text.slice(0, 4000) : undefined; } catch (_) { return undefined; }
  };
  var reactInfo = function (fiber, out) {
    var debugSource = fiber._debugSource;
    if (debugSource && debugSource.fileName) out.source = shortSource(debugSource.fileName, debugSource.lineNumber);
    if (fiber._debugStack) out.frames = stackFrames(fiber._debugStack.stack);
    var seen = [];
    for (var node = fiber, depth = 0; node && depth < 200 && out.code.length < 4; node = node.return, depth += 1) {
      var type = node.type;
      var fn = typeof type === "function" ? type : type && typeof type === "object" ? type.render || type.type : null;
      if (typeof fn !== "function" || seen.indexOf(fn) >= 0) continue;
      seen.push(fn);
      var name = fn.displayName || fn.name;
      if (name && !out.component) out.component = String(name);
      var text = fnText(fn);
      if (text) out.code.push({ name: name ? String(name).slice(0, 80) : undefined, fn: text });
    }
  };
  var vueInfo = function (instance, out) {
    for (var node = instance, depth = 0; node && depth < 30 && out.code.length < 4; node = node.parent, depth += 1) {
      var type = node.type || {};
      var name = type.__name || type.name;
      if (name && !out.component) out.component = String(name);
      if (type.__file && !out.source) out.source = shortSource(type.__file);
      var fn = type.setup || type.render || (node.render !== type.render ? node.render : null);
      var text = typeof fn === "function" ? fnText(fn) : undefined;
      if (text) out.code.push({ name: name ? String(name).slice(0, 80) : undefined, fn: text });
    }
  };
  var drawnBy = function (element) {
    var out = { code: [] };
    try {
      for (var node = element, depth = 0; node && depth < 30; node = node.parentElement, depth += 1) {
        var found = located(node);
        if (found) { out.source = found.source; if (found.component) out.component = found.component; }
        var fiber = fiberOf(node);
        if (fiber) { reactInfo(fiber, out); break; }
        if (node.__vueParentComponent) { vueInfo(node.__vueParentComponent, out); break; }
        if (found) break;
      }
    } catch (_) {}
    return out;
  };
  var controls = "button, a, input, select, textarea, label, summary, [role=button], [role=tab], [role=menuitem], [role=link]";
  var classOf = function (element) {
    var cls = typeof element.className === "string" ? element.className : element.getAttribute("class") || "";
    var parts = cls.trim().split(/\s+/).filter(function (c) { return c && c.length <= 40; }).slice(0, 2);
    return parts.length ? parts.join(".") : undefined;
  };
  var describe = function (element, withHtml) {
    var name = element.getAttribute("aria-label") || element.getAttribute("title") || element.getAttribute("alt");
    var described = {
      tag: element.tagName.toLowerCase(),
      selector: selectorOf(element),
      text: String(name || textOf(element, 80)).slice(0, 80) || undefined,
      id: element.id ? String(element.id).slice(0, 60) : undefined,
      cls: classOf(element),
      literal: literalOf(element),
    };
    var role = element.getAttribute("role");
    if (role) described.role = role.slice(0, 30);
    var href = element.closest && element.closest("a[href]");
    if (href) { try { var u = new URL(href.getAttribute("href"), location.href); described.href = (u.origin + u.pathname).slice(0, 200); } catch (_) {} }
    var by = drawnBy(element);
    if (by.component) described.component = String(by.component).slice(0, 80);
    if (by.source) described.source = String(by.source).slice(0, 200);
    if (by.frames && by.frames.length) described.frames = by.frames;
    if (by.code.length) described.code = by.code;
    var rect = visible(element.getBoundingClientRect());
    if (rect) described.rect = rect;
    if (withHtml) described.html = String(element.outerHTML || "").slice(0, 2000);
    return described;
  };

  // MARK: markers, the numbered picks
  var markers = [];
  var popped = 0;
  var drawMarkers = function () {
    marks.textContent = "";
    var highest = 0;
    markers.forEach(function (marker) {
      var fresh = marker.number > popped;
      highest = Math.max(highest, marker.number);
      var rect = null;
      if (marker.rect) {
        rect = { left: marker.rect.x - window.scrollX, top: marker.rect.y - window.scrollY, width: marker.rect.width, height: marker.rect.height };
      } else {
        var element = null;
        try { element = marker.selector ? document.querySelector(marker.selector) : null; } catch (_) {}
        if (!element) return;
        rect = element.getBoundingClientRect();
      }
      var mark = document.createElement("div");
      mark.className = fresh ? "mark new" : "mark";
      place(mark, rect.left, rect.top, rect.width, rect.height);
      var pin = document.createElement("div");
      pin.className = fresh ? "pin new" : "pin";
      pin.textContent = String(marker.number);
      place(pin, Math.max(0, rect.left - 9), Math.max(0, rect.top - 9));
      marks.appendChild(mark);
      marks.appendChild(pin);
    });
    popped = highest;
  };
  var hovered = null;
  var showBox = function (element) {
    hovered = element;
    box.className = "box";
    if (!element) { box.style.display = "none"; label.style.display = "none"; return; }
    var rect = element.getBoundingClientRect();
    place(box, rect.left, rect.top, rect.width, rect.height);
    box.style.display = "block";
    var name = element.tagName.toLowerCase();
    var by = null;
    try { var fiber = null; for (var n = element, d = 0; n && d < 30 && !fiber; n = n.parentElement, d += 1) fiber = fiberOf(n); if (fiber) { by = {}; for (var f = fiber, i = 0; f && i < 200; f = f.return, i += 1) { var t = f.type; var fn = typeof t === "function" ? t : t && typeof t === "object" ? t.render || t.type : null; if (fn && (fn.displayName || fn.name)) { by = fn.displayName || fn.name; break; } } } } catch (_) {}
    label.textContent = name + (typeof by === "string" ? "  " + by : "") + "  " + Math.round(rect.width) + "×" + Math.round(rect.height);
    place(label, Math.max(0, rect.left), rect.top >= 20 ? rect.top - 18 : rect.bottom + 2);
    label.style.display = "block";
  };
  var frame = 0;
  var redraw = safe(function () {
    if (frame) return;
    frame = requestAnimationFrame(safe(function () {
      frame = 0;
      drawMarkers();
      if (hovered) showBox(hovered);
    }));
  });

  // What a region covers: the topmost element at points across it, their closest shared
  // container, and their text.
  var covering = function (rect) {
    var seen = [];
    for (var row = 0; row < 5; row += 1) {
      for (var column = 0; column < 5; column += 1) {
        var element = elementAt(rect.x + (rect.width * (column + 0.5)) / 5, rect.y + (rect.height * (row + 0.5)) / 5);
        if (element && element !== document.documentElement && element !== document.body && seen.indexOf(element) < 0) seen.push(element);
      }
    }
    var container = seen[0] || document.body;
    var containsAll = function (candidate) { return seen.every(function (element) { return candidate.contains(element); }); };
    while (container && container !== document.body && !containsAll(container)) container = container.parentElement;
    var texts = [];
    // The innermost elements: a container's text and place are its children's.
    var inner = seen.filter(function (element) {
      return element !== container && !seen.some(function (other) { return other !== element && element.contains(other); });
    });
    var covers = (inner.length ? inner : seen).slice(0, 8).map(function (element) {
      var text = textOf(element, 120);
      // Each piece of text once: a container's text holds its children's.
      if (text && !texts.some(function (t) { return t.indexOf(text) >= 0; })) {
        texts = texts.filter(function (t) { return text.indexOf(t) < 0; });
        texts.push(text);
      }
      return describe(element, false);
    });
    return { container: container ? describe(container, false) : undefined, covers: covers, text: texts.join(" | ").slice(0, 600) };
  };

  // MARK: the pen (recording only): hold Shift and the pen follows the pointer until Shift comes
  // up; Shift-drag draws too. Without Shift the page works as it does unrecorded.
  var MAX_POINTS = 2000;
  var recording = false;
  var mode = "browse";
  var stroke = null;
  var pointer = null;
  var shiftPen = false;
  var penned = false;
  var fadeTimers = [];
  var sizeInk = safe(function () {
    var ratio = window.devicePixelRatio || 1;
    ink.width = Math.round(window.innerWidth * ratio);
    ink.height = Math.round(window.innerHeight * ratio);
    ink.style.width = window.innerWidth + "px";
    ink.style.height = window.innerHeight + "px";
    inkContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  });
  sizeInk();
  var clearFade = function () {
    fadeTimers.forEach(clearTimeout);
    fadeTimers = [];
    ink.style.transition = "";
    ink.style.opacity = "1";
  };
  // Like Scrawl's own ink (smooth_ink_points in src/sketch.rs and the overlay shader): it
  // holds for 650 ms after the pen lifts, then fades out over 650 ms.
  var fadeInk = function () {
    fadeTimers.push(setTimeout(safe(function () {
      ink.style.transition = "opacity .65s cubic-bezier(.5,0,1,1)";
      ink.style.opacity = "0";
      fadeTimers.push(setTimeout(safe(function () {
        inkContext.clearRect(0, 0, window.innerWidth, window.innerHeight);
        clearFade();
      }), 670));
    }), 650));
  };
  // The pen, as Scrawl draws it: the pointer is followed through a streamline filter, and the
  // line thins as it speeds up (simulated pressure), about 4.5 px across at rest.
  var pen = null;
  var penWidth = function (pressure) { return 4.5 * Math.min(1.15, Math.max(0.55, pressure)); };
  var penDot = function (point) {
    inkContext.fillStyle = "#ff3b30";
    inkContext.beginPath();
    inkContext.arc(point[0], point[1], penWidth(0.85) / 2, 0, Math.PI * 2);
    inkContext.fill();
  };
  var penStart = function (point) {
    pen = { last: [point[0], point[1]], mid: [point[0], point[1]], pressure: 0.85 };
  };
  var penTo = function (point) {
    if (!pen) penStart(point);
    var prev = pen.last;
    var next = [prev[0] + (point[0] - prev[0]) * 0.45, prev[1] + (point[1] - prev[1]) * 0.45];
    var d = Math.hypot(next[0] - prev[0], next[1] - prev[1]);
    if (d < 0.5) return;
    var speed = Math.min(1, d / 14);
    var before = pen.pressure;
    pen.pressure = Math.min(1.12, Math.max(0.65, before + (1.08 - 0.36 * speed - before) * 0.32));
    // A quadratic through the midpoints, so corners come out round.
    var mid = [(prev[0] + next[0]) / 2, (prev[1] + next[1]) / 2];
    inkContext.strokeStyle = "#ff3b30";
    inkContext.lineCap = "round";
    inkContext.lineJoin = "round";
    inkContext.lineWidth = penWidth((before + pen.pressure) / 2);
    inkContext.beginPath();
    inkContext.moveTo(pen.mid[0], pen.mid[1]);
    inkContext.quadraticCurveTo(prev[0], prev[1], mid[0], mid[1]);
    inkContext.stroke();
    pen.last = next;
    pen.mid = mid;
  };
  var penEnd = function (point) {
    if (!pen) return;
    // Close the gap the filter leaves behind the pointer.
    inkContext.lineWidth = penWidth(pen.pressure);
    inkContext.beginPath();
    inkContext.moveTo(pen.mid[0], pen.mid[1]);
    inkContext.lineTo(point[0], point[1]);
    inkContext.stroke();
    pen = null;
  };
  var startStroke = function (x, y, byKey) {
    if (stroke) return;
    stroke = { started: now(), points: [[x, y, 0]], byKey: byKey };
    if (byKey) return;
    clearFade();
    penStart(stroke.points[0]);
    penDot(stroke.points[0]);
  };
  var extendStroke = function (event) {
    var last = stroke.points[stroke.points.length - 1];
    var dx = event.clientX - last[0], dy = event.clientY - last[1];
    if (dx * dx + dy * dy < 4 || stroke.points.length >= MAX_POINTS) return;
    if (stroke.byKey && stroke.points.length === 1) {
      clearFade();
      stroke.started = now();
      penStart(last);
      penDot(last);
    }
    var point = [event.clientX, event.clientY, now() - stroke.started];
    penTo(point);
    stroke.points.push(point);
  };
  var underStroke = function (points) {
    var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    points.forEach(function (p) { left = Math.min(left, p[0]); top = Math.min(top, p[1]); right = Math.max(right, p[0]); bottom = Math.max(bottom, p[1]); });
    var diagonal = Math.hypot(right - left, bottom - top);
    var first = points[0], last = points[points.length - 1];
    var gap = Math.hypot(last[0] - first[0], last[1] - first[1]);
    var samples = [];
    if (points.length > 8 && diagonal > 24 && gap < diagonal * 0.3) {
      for (var row = 0; row < 5; row += 1) for (var column = 0; column < 5; column += 1) samples.push([left + ((right - left) * (column + 0.5)) / 5, top + ((bottom - top) * (row + 0.5)) / 5]);
    } else {
      var step = Math.max(1, Math.floor(points.length / 12));
      for (var index = 0; index < points.length; index += step) samples.push(points[index]);
      samples.push(last);
    }
    var hits = [];
    samples.forEach(function (sample) {
      var element = elementAt(sample[0], sample[1]);
      if (!element || element === document.documentElement || element === document.body) return;
      element = element.closest(controls) || element;
      for (var i = 0; i < hits.length; i += 1) if (hits[i].element === element) { hits[i].count += 1; return; }
      hits.push({ element: element, count: 1 });
    });
    // What was circled is what lies inside the ink, not the card around it: weigh each element
    // by how much of it the stroke's box covers.
    var boxArea = Math.max(1, (right - left) * (bottom - top));
    hits.forEach(function (hit) {
      var r = hit.element.getBoundingClientRect();
      var w = Math.max(0, Math.min(r.right, right) - Math.max(r.left, left));
      var h = Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top));
      var area = Math.max(1, r.width * r.height);
      hit.score = hit.count * Math.min(1, (w * h) / Math.min(area, boxArea * 4));
    });
    hits.sort(function (a, b) { return b.score - a.score || b.count - a.count; });
    // A card around what was circled says less than what's in it.
    hits = hits.filter(function (hit, index) {
      return !hits.slice(0, index).some(function (better) { return hit.element.contains(better.element); });
    });
    return hits.slice(0, 5).map(function (hit) { return describe(hit.element, false); });
  };
  var endStroke = function () {
    var done = stroke;
    stroke = null;
    if (done.points.length === 1) done.points.push(done.points[0].slice());
    penEnd(done.points[done.points.length - 1]);
    var duration = now() - done.started;
    done.points.forEach(function (point) { point[2] = Math.min(point[2], duration); });
    fadeInk();
    post({ kind: "stroke", t0: done.started, t1: done.started + duration, points: done.points, viewport: viewport(), elements: underStroke(done.points) });
  };
  var viewport = function () { return { width: window.innerWidth, height: window.innerHeight }; };
  var swallow = function (event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };
  var picking = function () { return mode === "element" || mode === "region"; };
  var liftShiftPen = function () {
    shiftPen = false;
    document.documentElement.style.cursor = picking() && mode === "region" ? "crosshair" : "";
    if (!stroke || !stroke.byKey) return;
    if (stroke.points.length === 1) stroke = null;
    else endStroke();
  };
  var editable = function (node) {
    return !!node && node.nodeType === 1 && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName));
  };

  // MARK: listeners
  var drawing = null;
  var drawnRect = function (event) {
    return {
      left: Math.min(drawing.x, event.clientX), top: Math.min(drawing.y, event.clientY),
      right: Math.max(drawing.x, event.clientX), bottom: Math.max(drawing.y, event.clientY),
    };
  };
  var onShift = safe(function (event) {
    if (!recording) return;
    if (event.key !== "Shift") {
      if (event.type === "keydown" && shiftPen && (!stroke || stroke.points.length === 1)) liftShiftPen();
      return;
    }
    if (event.type === "keyup") { liftShiftPen(); return; }
    if (event.repeat || shiftPen || editable(event.target) || drawing) return;
    shiftPen = true;
    document.documentElement.style.cursor = "crosshair";
    if (pointer && !stroke) startStroke(pointer[0], pointer[1], true);
  });
  var onMove = safe(function (event) {
    pointer = [event.clientX, event.clientY];
    if (recording && !drawing) {
      if (!stroke && shiftPen) startStroke(event.clientX, event.clientY, true);
      if (stroke) { extendStroke(event); swallow(event); return; }
    }
    if (drawing) {
      var rect = drawnRect(event);
      box.className = "box region";
      place(box, rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      box.style.display = "block";
      label.textContent = Math.round(rect.right - rect.left) + "×" + Math.round(rect.bottom - rect.top);
      place(label, Math.max(0, rect.left), rect.top >= 20 ? rect.top - 18 : rect.bottom + 2);
      label.style.display = "block";
      swallow(event);
      return;
    }
    if (mode === "element") showBox(elementAt(event.clientX, event.clientY));
  });
  var onPress = safe(function (event) {
    if (event.button !== 0) return;
    if (mode === "region") {
      drawing = drawing || { x: event.clientX, y: event.clientY };
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.type === "mousedown") event.preventDefault();
      return;
    }
    if (mode === "element") { event.stopPropagation(); event.stopImmediatePropagation(); return; }
    if (recording && (event.shiftKey || stroke)) {
      startStroke(event.clientX, event.clientY, false);
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.type === "mousedown") event.preventDefault();
      return;
    }
    penned = false;
  });
  var onRelease = safe(function (event) {
    if (event.button !== 0) return;
    if (drawing) {
      var drawn = drawnRect(event);
      drawing = null;
      swallow(event);
      showBox(null);
      var rect = visible(drawn);
      if (!rect || rect.width < 6 || rect.height < 6) return;
      var found = covering(rect);
      post({
        kind: "pick", t: now(), viewport: viewport(),
        target: { kind: "region", rect: rect, scroll: { x: window.scrollX, y: window.scrollY }, container: found.container, covers: found.covers, text: found.text },
      });
      return;
    }
    if (mode === "element") {
      swallow(event);
      var picked = elementAt(event.clientX, event.clientY);
      if (!picked) return;
      showBox(null);
      var described = describe(picked, true);
      described.fullText = textOf(picked, 400);
      post({ kind: "pick", t: now(), viewport: viewport(), target: { kind: "element", element: described, scroll: { x: window.scrollX, y: window.scrollY } } });
      return;
    }
    if (recording && stroke) {
      if (!stroke.byKey) endStroke();
      penned = true;
      swallow(event);
    }
  });
  // Clicks: swallowed while picking, so links don't follow, and the one ending a stroke;
  // otherwise the page's own, reported while recording.
  var onClick = safe(function (event) {
    if (picking() || stroke || penned) {
      if (event.type === "click") penned = false;
      swallow(event);
      return;
    }
    if (!recording || event.type !== "click") return;
    var target = event.target && event.target.nodeType === 1 ? event.target : null;
    if (!target || ownsNode(target)) return;
    var element = target.closest(controls) || target;
    post({ kind: "click", t: now(), x: event.clientX, y: event.clientY, viewport: viewport(), element: describe(element, false) });
  });
  var onKey = safe(function (event) {
    if (event.key !== "Escape") return;
    if (drawing) { swallow(event); drawing = null; showBox(null); return; }
    if (stroke) {
      swallow(event);
      stroke = null;
      pen = null;
      shiftPen = false;
      document.documentElement.style.cursor = "";
      inkContext.clearRect(0, 0, window.innerWidth, window.innerHeight);
      return;
    }
    if (picking()) { swallow(event); post({ kind: "cancel" }); }
  });
  var onBlur = safe(function () { if (recording) liftShiftPen(); });
  var listeners = [
    ["mousemove", onMove], ["mousedown", onPress], ["pointerdown", onPress], ["mouseup", onRelease],
    ["click", onClick], ["dblclick", onClick], ["auxclick", onClick], ["submit", onClick], ["dragstart", onClick],
    ["keydown", onKey], ["keydown", onShift], ["keyup", onShift], ["blur", onBlur],
  ];
  listeners.forEach(function (entry) { window.addEventListener(entry[0], entry[1], true); });
  window.addEventListener("scroll", redraw, { capture: true, passive: true });
  window.addEventListener("resize", redraw, { capture: true, passive: true });
  window.addEventListener("resize", sizeInk, { capture: true, passive: true });

  // MARK: errors, reported while recording (message and file only, cut short)
  var reportError = function (message, source) {
    if (!recording) return;
    post({ kind: "error", t: now(), message: String(message || "").slice(0, 300), source: source ? String(source).slice(0, 200) : undefined });
  };
  window.addEventListener("error", safe(function (event) {
    if (event && event.message) reportError(event.message, event.filename ? shortSource(event.filename, event.lineno) : undefined);
  }), true);
  window.addEventListener("unhandledrejection", safe(function (event) {
    var reason = event && event.reason;
    reportError("Unhandled rejection: " + (reason && reason.message ? reason.message : String(reason)));
  }), true);

  // Every script the page loaded, for the app's source map lookups.
  var scripts = function () {
    var urls = [];
    var add = function (url) {
      if (url && /^https?:|^file:/.test(url) && urls.indexOf(url) < 0 && urls.length < 300) urls.push(url);
    };
    Array.prototype.forEach.call(document.scripts, function (s) { add(s.src); });
    try {
      performance.getEntriesByType("resource").forEach(function (entry) {
        if (entry.initiatorType === "script" || /\.(m?js|jsx|tsx?|vue|svelte)(\?|$)/.test(entry.name)) add(entry.name);
      });
    } catch (_) {}
    return urls;
  };

  window.__scrawlBrowse = {
    mode: safe(function (next) {
      mode = next === "element" || next === "region" ? next : "browse";
      drawing = null;
      showBox(null);
      document.documentElement.style.cursor = mode === "region" ? "crosshair" : "";
    }),
    recording: safe(function (on) {
      recording = !!on;
      if (!recording) { stroke = null; pen = null; shiftPen = false; penned = false; document.documentElement.style.cursor = mode === "region" ? "crosshair" : ""; }
    }),
    // Shift as the app saw it while the page didn't have the keyboard.
    shift: safe(function (down) { onShift({ key: "Shift", type: down ? "keydown" : "keyup", repeat: false, target: null }); }),
    markers: safe(function (next) { markers = Array.isArray(next) ? next : []; drawMarkers(); }),
    scripts: function () { try { return JSON.stringify(scripts()); } catch (_) { return "[]"; } },
  };
  post({ kind: "ready", url: location.href, title: document.title });
})();
