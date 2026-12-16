/* leakpath playground. Everything runs locally; this page has no network access (CSP connect-src 'none'). */
(function () {
  "use strict";
  var lp = window.leakpath;
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  var plural = function (n, word) { return n + " " + word + (n === 1 ? "" : "s"); };
  var ROLE = { u: "reads attacker text", p: "reads your data", x: "sends it out" };
  var GRADE_COLOR = { A: "#89ca78", B: "#56b6c2", C: "#e5c07b", D: "#f0884f", F: "#ef596f" };

  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 1800);
  }

  function copy(text, what) {
    var done = function () { toast((what || "Copied") + " ✓"); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { prompt("Copy this:", text); });
    else prompt("Copy this:", text);
  }

  // ---------------------------------------------------------------- playground
  var last;

  function stop(kind, ref) {
    var s = el("div", "stop " + kind);
    s.appendChild(el("span", "role", ROLE[kind]));
    var name = ref.tool === "*" ? ref.server : ref.server + "." + ref.tool;
    var t = el("span", "tool", name);
    t.title = name;
    s.appendChild(t);
    return s;
  }

  function render(r) {
    last = r;
    var d = lp.cardData(r);
    var stamp = $("stamp");
    stamp.className = "stamp g-" + d.g;
    // restart the stamp animation
    void stamp.offsetWidth;
    $("grade").textContent = d.g;
    $("verdict").textContent = lp.GRADE_TEXT[d.g];
    var bits = [plural(d.s, "MCP server"), plural(d.p, "leak path")];
    if (d.f[0]) bits.push(d.f[0] + " critical");
    if (d.f[1]) bits.push(d.f[1] + " high");
    if (d.f[2]) bits.push(d.f[2] + " medium");
    if (d.q) bits.push("guarded");
    $("summary").textContent = bits.join(" · ");
    $("meta").textContent = "leakpath v" + lp.VERSION + " · offline engine";

    var paths = $("paths");
    paths.textContent = "";
    $("paths-wrap").hidden = r.paths.length === 0;
    r.paths.slice(0, 6).forEach(function (p, i) {
      var li = el("li", "path");
      li.style.animationDelay = i * 0.05 + "s";
      li.appendChild(stop("u", p.untrusted));
      li.appendChild(el("span", "arrow"));
      li.appendChild(stop("p", p.private));
      li.appendChild(el("span", "arrow"));
      li.appendChild(stop("x", p.exfil));
      paths.appendChild(li);
    });
    $("more").textContent = r.paths.length > 6 ? "+ " + plural(r.paths.length - 6, "more path") + ". Run npx leakpath -v to see all of them." : "";

    var servers = $("servers");
    servers.textContent = "";
    r.servers.forEach(function (s) {
      var li = el("li");
      li.appendChild(el("span", "name", s.config.name));
      if (s.config.disabled) li.appendChild(el("span", "chip none", "disabled"));
      else if (!s.caps.length) li.appendChild(el("span", "chip none", "no risky capabilities"));
      s.caps.forEach(function (c) { li.appendChild(el("span", "chip " + c, c)); });
      li.appendChild(el("span", "src", s.source === "catalog" ? "known: " + s.catalogMatch : s.source === "unknown" ? "guessed from its name" : s.source));
      servers.appendChild(li);
    });

    var findings = $("findings");
    findings.textContent = "";
    var shown = r.findings.filter(function (f) { return f.severity !== "info"; });
    if (!shown.length) findings.appendChild(el("li", "finding low", "Nothing above info level. Run npx leakpath --live to check the real tool lists for poisoning."));
    shown.forEach(function (f) {
      var li = el("li", "finding " + f.severity);
      li.appendChild(el("span", "sev", f.severity.toUpperCase()));
      li.appendChild(el("span", "rule", f.rule));
      li.appendChild(el("span", "title", f.title));
      li.appendChild(el("p", "", f.detail));
      li.appendChild(el("p", "fix", f.fix));
      findings.appendChild(li);
    });

    $("card-link").href = "#card=" + lp.encodeCard(d);
    $("empty").hidden = true;
    $("error").hidden = true;
    $("result").hidden = false;
  }

  function analyze() {
    var text = $("config").value;
    if (!text.trim()) {
      $("empty").hidden = false;
      $("error").hidden = true;
      $("result").hidden = true;
      return;
    }
    try {
      render(lp.analyzeText(text, $("client").value));
    } catch (e) {
      $("error").textContent = e.message;
      $("error").hidden = false;
      $("result").hidden = true;
      $("empty").hidden = true;
    }
  }

  var timer;
  $("config").addEventListener("input", function () {
    clearTimeout(timer);
    timer = setTimeout(analyze, 220);
  });
  $("client").addEventListener("change", analyze);
  document.querySelectorAll("[data-example]").forEach(function (b) {
    b.addEventListener("click", function () {
      var ex = window.LEAKPATH_EXAMPLES[b.getAttribute("data-example")];
      $("config").value = ex.text;
      $("client").value = ex.client;
      analyze();
    });
  });
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () { copy(b.getAttribute("data-copy"), "Command copied"); });
  });

  // ---------------------------------------------------------------- card
  var FONT = '"JB", ui-monospace, Menlo, Consolas, monospace';

  function fitText(ctx, text, max) {
    if (ctx.measureText(text).width <= max) return text;
    while (text.length > 1 && ctx.measureText(text + "…").width > max) text = text.slice(0, -1);
    return text + "…";
  }

  function drawCard(d) {
    var cv = $("card");
    var ctx = cv.getContext("2d");
    var W = cv.width, H = cv.height, col = GRADE_COLOR[d.g];

    ctx.fillStyle = "#0b0e13";
    ctx.fillRect(0, 0, W, H);
    var g1 = ctx.createRadialGradient(W * 0.92, -40, 10, W * 0.92, -40, 620);
    g1.addColorStop(0, "rgba(239,89,111,0.30)");
    g1.addColorStop(1, "rgba(239,89,111,0)");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);
    var g2 = ctx.createRadialGradient(-60, H * 0.7, 10, -60, H * 0.7, 560);
    g2.addColorStop(0, "rgba(213,95,222,0.20)");
    g2.addColorStop(1, "rgba(213,95,222,0)");
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(255,255,255,0.035)";
    ctx.lineWidth = 1;
    for (var x = 0; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); ctx.stroke(); }
    for (var y = 0; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke(); }

    // wordmark
    [["#d55fde", 64], ["#e5c07b", 82], ["#ef596f", 100]].forEach(function (p) {
      ctx.fillStyle = p[0];
      ctx.beginPath(); ctx.arc(p[1], 70, 7, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 30px " + FONT;
    ctx.textBaseline = "middle";
    ctx.fillText("leakpath", 120, 71);
    ctx.fillStyle = "#7f8896";
    ctx.font = "400 16px " + FONT;
    ctx.textAlign = "right";
    ctx.fillText("MCP LEAK-PATH SCAN" + (d.v ? "  ·  v" + d.v : ""), W - 64, 71);
    ctx.textAlign = "left";

    // stamp
    ctx.save();
    ctx.translate(236, 330);
    ctx.rotate(-0.16);
    ctx.shadowColor = col;
    ctx.shadowBlur = 40;
    ctx.strokeStyle = col;
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(0, 0, 128, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 112, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = col;
    ctx.font = "800 150px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(d.g, 0, 8);
    ctx.font = "700 15px " + FONT;
    ctx.fillText("GRADE", 0, -84);
    ctx.restore();
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    // headline
    var X = 430;
    ctx.fillStyle = "#7f8896";
    ctx.font = "400 26px " + FONT;
    ctx.fillText("My AI agent setup:", X, 215);
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 58px " + FONT;
    ctx.fillText(fitText(ctx, lp.GRADE_TEXT[d.g], W - X - 60), X, 285);

    // stats line with highlighted numbers
    var segs = [[String(d.p), col], [d.p === 1 ? " leak path" : " leak paths", "#d7dce4"], ["  ·  ", "#4b5463"], [String(d.s), col], [d.s === 1 ? " MCP server" : " MCP servers", "#d7dce4"]];
    if (d.t) segs.push(["  ·  ", "#4b5463"], [String(d.t), "#ef596f"], [d.t === 1 ? " poisoned tool" : " poisoned tools", "#d7dce4"]);
    else if (d.f[0] + d.f[1]) segs.push(["  ·  ", "#4b5463"], [String(d.f[0] + d.f[1]), col], [d.f[0] + d.f[1] === 1 ? " serious finding" : " serious findings", "#d7dce4"]);
    var size = 26;
    var total = function () { ctx.font = "700 " + size + "px " + FONT; return segs.reduce(function (n, s) { return n + ctx.measureText(s[0]).width; }, 0); };
    while (size > 16 && total() > W - X - 64) size--;
    var cx = X;
    segs.forEach(function (s) { ctx.fillStyle = s[1]; ctx.fillText(s[0], cx, 345); cx += ctx.measureText(s[0]).width; });

    // route
    var ry = 445;
    if (d.x) {
      var stops = [["#d55fde", d.x[0], "reads attacker text"], ["#e5c07b", d.x[1], "reads your data"], ["#ef596f", d.x[2], "sends it out"]];
      var step = (W - X - 64) / 3;
      stops.forEach(function (s, i) {
        var sx = X + i * step;
        if (i > 0) {
          ctx.strokeStyle = "#4b5463";
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(sx - step + 30, ry); ctx.lineTo(sx - 22, ry); ctx.stroke();
          ctx.fillStyle = "#7f8896";
          ctx.beginPath(); ctx.moveTo(sx - 12, ry); ctx.lineTo(sx - 24, ry - 7); ctx.lineTo(sx - 24, ry + 7); ctx.fill();
        }
        ctx.fillStyle = s[0];
        ctx.shadowColor = s[0];
        ctx.shadowBlur = 18;
        ctx.beginPath(); ctx.arc(sx + 9, ry, 9, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.font = "800 24px " + FONT;
        ctx.fillText(fitText(ctx, s[1], step - 40), sx, ry + 44);
        ctx.fillStyle = "#7f8896";
        ctx.font = "400 15px " + FONT;
        ctx.fillText(s[2], sx, ry + 70);
      });
    } else {
      ctx.fillStyle = "#89ca78";
      ctx.font = "700 24px " + FONT;
      ctx.fillText("✓ no untrusted → private → exfil path", X, ry + 10);
    }
    if (d.q) {
      ctx.fillStyle = "#89ca78";
      ctx.font = "700 18px " + FONT;
      ctx.fillText("● guarded by leakpath", X, ry - 46);
    }

    // footer
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(0, H - 74, W, 74);
    ctx.font = "400 21px " + FONT;
    ctx.fillStyle = "#7f8896";
    ctx.fillText("Scan yours →", 64, H - 30);
    var w = ctx.measureText("Scan yours → ").width;
    ctx.fillStyle = "#e5c07b";
    ctx.font = "700 21px " + FONT;
    ctx.fillText("npx leakpath", 64 + w, H - 30);
    ctx.fillStyle = "#7f8896";
    ctx.font = "400 19px " + FONT;
    ctx.textAlign = "right";
    ctx.fillText("muhammadaiez.github.io/leakpath", W - 64, H - 30);
    ctx.textAlign = "left";
  }

  function altText(d) {
    var s = "Grade " + d.g + ": " + lp.GRADE_TEXT[d.g] + ". " + plural(d.p, "leak path") + " across " + plural(d.s, "MCP server") + ".";
    if (d.x) s += " Example: " + d.x[0] + " reads attacker text, " + d.x[1] + " reads your data, " + d.x[2] + " sends it out.";
    return s;
  }

  function showCard(hash) {
    var d = lp.decodeCard(hash);
    $("playground").hidden = true;
    $("cardview").hidden = false;
    window.scrollTo(0, 0);
    if (!d) {
      $("card-alt").textContent = "This card link is damaged. Scan your own setup below.";
      $("card").hidden = true;
      return;
    }
    $("card").hidden = false;
    $("card-alt").textContent = altText(d);
    var fonts = document.fonts ? Promise.all(["800 40px JB", "700 20px JB", "400 20px JB"].map(function (f) { return document.fonts.load(f); })) : Promise.resolve();
    fonts.then(function () { drawCard(d); }, function () { drawCard(d); });

    var url = location.href;
    var text = d.g === "A" || d.g === "B"
      ? "My AI agent setup scored " + d.g + " on leakpath: no easy way for a prompt injection to leak my data. Check yours, it runs in your browser:"
      : "My AI agent setup scored " + d.g + " on leakpath: " + plural(d.p, "path") + " a prompt injection could use to leak my data. Check yours, it runs in your browser:";
    $("tweet").href = "https://x.com/intent/post?text=" + encodeURIComponent(text) + "&url=" + encodeURIComponent(url);
    $("tweet").target = "_blank";
    $("dl").onclick = function () {
      $("card").toBlob(function (blob) {
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "leakpath-grade-" + d.g + ".png";
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      }, "image/png");
    };
    $("copylink").onclick = function () { copy(url, "Link copied"); };
  }

  function route() {
    var m = /^#card=([A-Za-z0-9_-]+)$/.exec(location.hash);
    if (m) return showCard(m[1]);
    $("cardview").hidden = true;
    $("playground").hidden = false;
  }
  window.addEventListener("hashchange", route);
  route();
})();
