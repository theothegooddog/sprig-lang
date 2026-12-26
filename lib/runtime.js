/*! Sprig 0.3 — SwiftUI-style views for the web. */
(function (global) {
"use strict";

function SprigError(message, line) { var e = new Error(message); e.sprig = true; e.line = line || null; return e; }
var cap = function (s) { return s.charAt(0).toUpperCase() + s.slice(1); };
var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

/* ---------------- Lexer ---------------- */
var PUNCT = ["..<", "...", "??", "?.", "==", "!=", "<=", ">=", "&&", "||", "+=", "-=", "*=", "/=", "->", "(", ")", "{", "}", "[", "]", ",", ":", ";", ".", "+", "-", "*", "/", "%", "<", ">", "!", "=", "?", "$", "@", "\\", "#", "&"];

function lex(src, lineOffset) {
  var toks = [], i = 0, line = 1 + (lineOffset || 0), nl = true, n = src.length;
  function isDigit(c) { return c >= "0" && c <= "9"; }
  while (i < n) {
    var c = src[i];
    if (c === "\n") { line++; nl = true; i++; continue; }
    if (c === " " || c === "\t" || c === "\r" || c === "\u00a0") { i++; continue; }
    if (c === ";") { nl = true; i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") { i += 2; while (i < n && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") line++; i++; } i += 2; continue; }
    var start = i, tl = line;
    var push = function (type, value) { toks.push({ type: type, value: value, line: tl, nl: nl }); nl = false; };
    if (isDigit(c)) {
      if (c === "0" && src[i + 1] === "x") { i += 2; while (i < n && /[0-9a-fA-F_]/.test(src[i])) i++; push("num", parseInt(src.slice(start + 2, i).replace(/_/g, ""), 16)); continue; }
      while (i < n && (isDigit(src[i]) || src[i] === "_")) i++;
      if (src[i] === "." && isDigit(src[i + 1] || "")) { i++; while (i < n && (isDigit(src[i]) || src[i] === "_")) i++; }
      if ((src[i] === "e" || src[i] === "E") && /[0-9+-]/.test(src[i + 1] || "")) { i += 2; while (i < n && isDigit(src[i])) i++; }
      push("num", parseFloat(src.slice(start, i).replace(/_/g, ""))); continue;
    }
    if (/[A-Za-z_]/.test(c)) { while (i < n && /[A-Za-z0-9_]/.test(src[i])) i++; push("ident", src.slice(start, i)); continue; }
    if (c === "`") { var bt = src.indexOf("`", i + 1); if (bt < 0) throw SprigError("Missing closing `", tl); push("ident", src.slice(i + 1, bt)); i = bt + 1; continue; }
    if (c === '"' && src.startsWith('"""', i)) {
      var endq = src.indexOf('"""', i + 3);
      if (endq < 0) throw SprigError("This multi-line string is missing its closing \"\"\"", tl);
      var body = src.slice(i + 3, endq).replace(/^[ \t]*\n/, "");
      var lastNl = body.lastIndexOf("\n"), indent = lastNl >= 0 && /^[ \t]*$/.test(body.slice(lastNl + 1)) ? body.slice(lastNl + 1) : "";
      if (lastNl >= 0 && indent === body.slice(lastNl + 1)) body = body.slice(0, lastNl);
      if (indent) body = body.split("\n").map(function (l) { return l.startsWith(indent) ? l.slice(indent.length) : l.replace(/^[ \t]+/, ""); }).join("\n");
      for (var q = i; q < endq; q++) if (src[q] === "\n") line++;
      push("str", [body]); i = endq + 3; continue;
    }
    if (c === '"' || c === "\u201c" || c === "\u201d") {
      var curly = c !== '"'; i++;
      var parts = [], buf = "";
      for (;;) {
        if (i >= n || src[i] === "\n") throw SprigError("This string is missing its closing quote", tl);
        var ch = src[i];
        if (ch === '"' || (curly && (ch === "\u201d" || ch === "\u201c"))) { i++; break; }
        if (ch === "\\") {
          var nx = src[i + 1];
          if (nx === "(") {
            i += 2;
            var depth = 1, s = i, inStr = false;
            while (i < n) {
              var d = src[i];
              if (d === "\n") break;
              if (inStr) { if (d === "\\") { i += 2; continue; } if (d === '"' || d === "\u201d") inStr = false; }
              else if (d === '"' || d === "\u201c") inStr = true;
              else if (d === "(") depth++;
              else if (d === ")") { depth--; if (depth === 0) break; }
              i++;
            }
            if (depth !== 0) throw SprigError("A \\( … ) inside this string is missing its closing “)”", tl);
            if (buf) { parts.push(buf); buf = ""; }
            parts.push({ src: src.slice(s, i), line: tl });
            i++; continue;
          }
          var esc = { n: "\n", t: "\t", '"': '"', "\\": "\\", "0": "\0" };
          buf += esc[nx] !== undefined ? esc[nx] : (nx || ""); i += 2; continue;
        }
        buf += ch; i++;
      }
      if (buf || !parts.length) parts.push(buf);
      push("str", parts); continue;
    }
    if (c === "\u2026") { i++; push("p", "..."); continue; }
    if (c === "\u2212") { i++; push("p", "-"); continue; }
    var m = null;
    for (var k = 0; k < PUNCT.length; k++) if (src.startsWith(PUNCT[k], i)) { m = PUNCT[k]; break; }
    if (!m) throw SprigError("Unexpected character “" + c + "”", tl);
    i += m.length; push("p", m);
  }
  toks.push({ type: "eof", value: null, line: line, nl: true });
  return toks;
}

/* ---------------- Parser ---------------- */
var PREC = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 3, ">": 3, "<=": 3, ">=": 3, "??": 4, "..<": 5, "...": 5, "+": 6, "-": 6, "*": 7, "/": 7, "%": 7 };
var ASSIGN = { "=": 1, "+=": 1, "-=": 1, "*=": 1, "/=": 1 };
var ACTION_MODS = { onTapGesture: 1, onAppear: 1, onSubmit: 1, onLongPressGesture: 1, task: 1, onDisappear: 1, onChange: 1, onReceive: 1, refreshable: 1, onDelete: 1, onMove: 1, onHover: 1 };
var DECL_MODS = { "private": 1, "fileprivate": 1, "public": 1, "internal": 1, "open": 1, "final": 1, "static": 1, "nonisolated": 1, "override": 1, "mutating": 1, "nonmutating": 1, "lazy": 1, "weak": 1, "unowned": 1, "required": 1, "convenience": 1, "dynamic": 1, "indirect": 1 };
var WRAPPERS = { Namespace: 1, ViewBuilder: 0, State: 1, StateObject: 1, ObservedObject: 1, EnvironmentObject: 1, Environment: 1, Binding: 1, Bindable: 1, Published: 1, AppStorage: 1, SceneStorage: 1, FocusState: 1, GestureState: 1 };
var STATE_W = { State: 1, StateObject: 1, AppStorage: 1, SceneStorage: 1, FocusState: 1, GestureState: 1 };
function isViewType(t) { return !!t && /(View|Scene)$/.test(t); }

function desc(t) {
  if (t.type === "eof") return "the end of the code";
  if (t.type === "str") return "a string";
  if (t.type === "num") return "the number " + t.value;
  return "“" + t.value + "”";
}
function newType(kind, name, line) {
  return { kind: kind, name: name, line: line, conform: [], attrs: [], props: [], computed: Object.create(null), methods: Object.create(null), inits: [], cases: [], rawType: null,
    statics: { props: [], computed: Object.create(null), methods: Object.create(null) }, staticVals: null, isView: false, isApp: false };
}

function Parser(src, lineOffset) { this.t = lex(src, lineOffset); this.i = 0; this.noTrailing = false; }
Parser.prototype = {
  pk: function (o) { return this.t[Math.min(this.i + (o || 0), this.t.length - 1)]; },
  isP: function (v, o) { var t = this.pk(o); return t.type === "p" && t.value === v; },
  isKw: function (v, o) { var t = this.pk(o); return t.type === "ident" && t.value === v; },
  isId: function (o) { return this.pk(o).type === "ident"; },
  next: function () { return this.t[this.i < this.t.length - 1 ? this.i++ : this.i]; },
  expectP: function (v) { var t = this.next(); if (t.type !== "p" || t.value !== v) throw SprigError("Expected “" + v + "” but found " + desc(t), t.line); return t; },
  expectIdent: function (what) { var t = this.next(); if (t.type !== "ident") throw SprigError("Expected " + (what || "a name") + " but found " + desc(t), t.line); return t.value; },
  expectKw: function (v) { var t = this.next(); if (t.type !== "ident" || t.value !== v) throw SprigError("Expected “" + v + "” but found " + desc(t), t.line); },
  eofCheck: function (line) { if (this.pk().type === "eof") throw SprigError("A “{” here is never closed with “}”", line); },
  skipBalanced: function (o, c) {
    var open = this.expectP(o), d = 1;
    while (d > 0) {
      var t = this.next();
      if (t.type === "eof") throw SprigError("A “" + o + "” here is never closed with “" + c + "”", open.line);
      if (t.type === "p") { if (t.value === o) d++; else if (t.value === c) d--; else if (c === ">" && t.value === "->") {} }
    }
  },
  skipLine: function () { var ln = this.pk().line; while (this.pk().type !== "eof" && this.pk().line === ln) this.next(); },

  typeText: function () {
    var s = "";
    while (this.isP("@")) { this.next(); this.expectIdent(); }
    while (this.isKw("some") || this.isKw("any") || this.isKw("inout") || this.isKw("borrowing") || this.isKw("consuming")) this.next();
    if (this.isP("[")) {
      this.next(); s = "[" + this.typeText();
      if (this.isP(":")) { this.next(); s += ":" + this.typeText(); }
      this.expectP("]"); s += "]";
    } else if (this.isP("(")) {
      this.next();
      while (!this.isP(")")) {
        if (this.isId() && (this.isP(":", 1) || (this.isId(1) && this.isP(":", 2)))) { while (!this.isP(":")) this.next(); this.next(); }
        this.typeText();
        if (this.isP(",")) this.next(); else break;
      }
      this.expectP(")"); s = "()";
      while (this.isKw("throws") || this.isKw("async")) this.next();
      if (this.isP("->")) { this.next(); s += "->" + this.typeText(); }
    } else {
      s = this.expectIdent("a type");
      while (this.isP(".") && this.isId(1)) { this.next(); s += "." + this.next().value; }
      if (this.isP("<")) this.skipBalanced("<", ">");
    }
    while ((this.isP("?") || this.isP("!")) && !this.pk().nl) { this.next(); s += "?"; }
    if (this.isP("&") && this.isId(1)) { this.next(); this.typeText(); }
    return s;
  },
  skipType: function () { if (this.isP(":")) { this.next(); return this.typeText(); } return null; },

  attrs: function () {
    var out = [];
    while (this.isP("@") && this.isId(1)) {
      this.next();
      var name = this.next().value, args = [];
      if (this.isP("(") && !this.pk().nl) args = this.args();
      out.push({ name: name, args: args });
    }
    return out;
  },
  declMods: function () {
    var m = {};
    while (this.isId() && DECL_MODS[this.pk().value] && !this.isP(":", 1) && !this.isP("=", 1) && !this.isP(".", 1) && !this.isP("(", 1) || (this.isId() && DECL_MODS[this.pk().value] && this.isP("(", 1) && this.isKw("set", 2))) {
      m[this.next().value] = true;
      if (this.isP("(") && this.isKw("set", 1)) this.skipBalanced("(", ")");
    }
    return m;
  },

  program: function () {
    var prog = { decls: [], views: Object.create(null), funcs: [], body: [], types: Object.create(null), preview: null, main: null };
    while (this.pk().type !== "eof") {
      var t = this.pk();
      if (this.isKw("import") && this.isId(1)) { this.next(); this.skipLine(); continue; }
      if (this.isP("#") && this.isKw("Preview", 1)) {
        this.next(); this.next();
        if (this.isP("(")) this.args();
        var pv = this.viewBlock();
        if (!prog.preview) prog.preview = pv;
        continue;
      }
      var attrs = this.attrs();
      this.declMods();
      if (this.isKw("struct") || this.isKw("class") || this.isKw("enum") || this.isKw("extension") || this.isKw("protocol") || this.isKw("actor")) { this.typeDecl(prog, attrs); continue; }
      var bareState = attrs.length && attrs.some(function (a) { return STATE_W[a.name]; }) && this.isId() && (this.isP("=", 1) || this.isP(":", 1));
      if (bareState || ((this.isKw("let") || this.isKw("var")) && this.isId(1))) {
        var isLet = bareState ? false : this.next().value === "let", nm = this.expectIdent();
        this.skipType();
        if (!this.isP("=")) throw SprigError("“" + nm + "” needs a starting value, like " + (isLet ? "let" : "var") + " " + nm + " = 0", t.line);
        this.next();
        var isState = !isLet || attrs.some(function (a) { return STATE_W[a.name]; });
        prog.decls.push({ kind: isState ? "state" : "let", name: nm, init: this.expr(), line: t.line });
        continue;
      }
      if (attrs.length && !(attrs.length === 1 && attrs[0].name === "ViewBuilder" && this.isKw("func"))) throw SprigError("@" + attrs[0].name + " has to go on a var or a type", t.line);
      if (this.isKw("view") && this.isId(1)) {
        this.next();
        var vn = this.expectIdent("a view name");
        if (!/^[A-Z]/.test(vn)) throw SprigError("View names start with a capital letter, like “" + cap(vn) + "”", t.line);
        var params = this.isP("(") ? this.params() : [];
        prog.views[vn] = { name: vn, params: params, body: this.viewBlock(), line: t.line };
        continue;
      }
      if (this.isKw("func") && this.isId(1)) { prog.funcs.push(this.funcDecl(attrs)); continue; }
      prog.body.push(this.viewItem());
    }
    return prog;
  },

  funcDecl: function (attrs) {
    var t = this.next(), name = this.expectIdent();
    if (this.isP("<")) this.skipBalanced("<", ">");
    var params = this.params(), rt = null;
    while (this.isKw("throws") || this.isKw("async") || this.isKw("rethrows")) this.next();
    if (this.isP("->")) { this.next(); rt = this.typeText(); }
    if (this.isKw("where")) while (!this.isP("{") && this.pk().type !== "eof") this.next();
    var isView = isViewType(rt) || (attrs || []).some(function (a) { return a.name === "ViewBuilder"; });
    return { name: name, params: params, body: isView ? this.viewBlock() : this.stmtBlock(), view: isView, line: t.line };
  },

  typeDecl: function (prog, attrs) {
    var t = this.next(), kw = t.value === "actor" ? "class" : t.value;
    if (kw === "protocol") { this.expectIdent(); while (!this.isP("{") && this.pk().type !== "eof") this.next(); this.skipBalanced("{", "}"); return; }
    var name = this.expectIdent("a type name");
    if (this.isP("<")) this.skipBalanced("<", ">");
    var conf = [];
    if (this.isP(":")) { this.next(); for (;;) { conf.push(this.typeText()); if (this.isP(",")) this.next(); else break; } }
    if (this.isKw("where")) while (!this.isP("{") && this.pk().type !== "eof") this.next();
    var td;
    if (kw === "extension") {
      td = prog.types[name];
      if (!td) {
        if (/^(String|Int|Double|Array|Color|View|Date|Bool)$/.test(name)) { this.skipBalanced("{", "}"); return; }
        throw SprigError("Can’t extend “" + name + "” because it isn’t defined above", t.line);
      }
      conf.forEach(function (c) { td.conform.push(c); });
    } else {
      if (prog.types[name]) throw SprigError("“" + name + "” is defined twice", t.line);
      td = newType(kw, name, t.line); td.conform = conf; td.attrs = attrs || []; prog.types[name] = td;
    }
    if (td.conform.indexOf("View") >= 0) td.isView = true;
    if (td.conform.indexOf("App") >= 0 || (attrs || []).some(function (a) { return a.name === "main"; })) { td.isApp = true; td.isView = true; if (!prog.main) prog.main = name; }
    if (kw === "enum" && conf.length && /^(String|Int|Double|Character)$/.test(conf[0])) td.rawType = conf[0];
    this.members(td, prog);
  },

  members: function (td, prog) {
    var open = this.expectP("{");
    while (!this.isP("}")) {
      this.eofCheck(open.line);
      var t = this.pk();
      if (this.isP("#")) { this.next(); this.skipLine(); continue; }
      var attrs = this.attrs(), mods = this.declMods(), tgt = mods.static ? td.statics : td;
      if (this.isKw("class") && (this.isKw("var", 1) || this.isKw("func", 1) || this.isKw("let", 1))) { this.next(); tgt = td.statics; }
      if (this.isKw("case") && td.kind === "enum") {
        this.next();
        for (;;) {
          var cn = this.expectIdent("a case name"), raw = null, assoc = false;
          if (this.isP("(")) { this.skipBalanced("(", ")"); assoc = true; }
          if (this.isP("=")) { this.next(); raw = this.expr(); }
          td.cases.push({ name: cn, raw: raw, assoc: assoc });
          if (this.isP(",")) this.next(); else break;
        }
        continue;
      }
      if ((this.isKw("let") || this.isKw("var")) && this.isId(1)) {
        var isLet = this.next().value === "let", nm = this.expectIdent(), ty = this.skipType();
        var viewish = isViewType(ty) || attrs.some(function (a) { return a.name === "ViewBuilder"; });
        if (this.isP("{")) { tgt.computed[nm] = { body: this.computedBody(viewish), view: viewish, line: t.line }; continue; }
        var def = null;
        if (this.isP("=")) { this.next(); def = this.expr(); }
        if (this.isP("{") && !this.pk().nl) this.skipBalanced("{", "}");
        var w = null, wargs = [];
        attrs.forEach(function (a) { if (WRAPPERS[a.name]) { w = a.name; wargs = a.args; } });
        tgt.props.push({ name: nm, def: def, type: ty, wrapper: w, wargs: wargs, isLet: isLet, optional: !!ty && /\?$/.test(ty), line: t.line });
        continue;
      }
      if (this.isKw("func")) { var f = this.funcDecl(attrs); f.mutating = !!mods.mutating; tgt.methods[f.name] = f; continue; }
      if (this.isKw("init")) {
        this.next();
        if (this.isP("?") || this.isP("!")) this.next();
        var ps = this.params();
        while (this.isKw("throws") || this.isKw("async")) this.next();
        td.inits.push({ params: ps, body: this.stmtBlock(), line: t.line });
        continue;
      }
      if (this.isKw("deinit")) { this.next(); this.skipBalanced("{", "}"); continue; }
      if (this.isKw("struct") || this.isKw("class") || this.isKw("enum") || this.isKw("extension") || this.isKw("protocol")) { this.typeDecl(prog, attrs); continue; }
      if (this.isKw("typealias") || this.isKw("associatedtype")) { this.next(); this.skipLine(); continue; }
      throw SprigError("Unexpected " + desc(t) + " inside " + td.name, t.line);
    }
    this.next();
  },

  computedBody: function (isView) {
    var open = this.expectP("{"), body = [];
    if (this.isKw("get") && this.isP("{", 1)) {
      this.next();
      body = isView ? this.viewBlock() : this.stmtBlock();
      if (this.isKw("set")) { this.next(); if (this.isP("(")) this.skipBalanced("(", ")"); this.stmtBlock(); }
      this.expectP("}");
      return body;
    }
    while (!this.isP("}")) { this.eofCheck(open.line); body.push(isView ? this.viewItem() : this.stmt()); }
    this.next();
    return body;
  },

  params: function () {
    this.expectP("(");
    var ps = [];
    while (!this.isP(")")) {
      while (this.isP("@")) { this.next(); this.expectIdent(); if (this.isP("(")) this.skipBalanced("(", ")"); }
      var first = this.expectIdent("a parameter name"), name = first, label = first;
      if (this.isId()) { name = this.next().value; label = first === "_" ? "" : first; }
      this.skipType();
      if (this.isP("...")) this.next();
      var def = null;
      if (this.isP("=")) { this.next(); def = this.expr(); }
      ps.push({ name: name, label: label, def: def });
      if (this.isP(",")) this.next(); else break;
    }
    this.expectP(")");
    return ps;
  },

  viewBlock: function () {
    var open = this.expectP("{"), items = [];
    while (!this.isP("}")) { this.eofCheck(open.line); items.push(this.viewItem()); }
    this.next();
    return items;
  },

  viewItem: function () {
    var t = this.pk();
    if (this.isKw("if")) {
      this.next();
      var conds = this.conds(), then = this.viewBlock(), els = null;
      if (this.isKw("else")) { this.next(); els = this.isKw("if") ? [this.viewItem()] : this.viewBlock(); }
      return { k: "if", conds: conds, then: then, els: els, line: t.line };
    }
    if (this.isKw("switch")) return this.switchStmt(true);
    if ((this.isKw("let") || this.isKw("var")) && this.isId(1)) {
      this.next();
      var name = this.expectIdent(); this.skipType(); this.expectP("=");
      return { k: "let", name: name, init: this.expr(), line: t.line };
    }
    if (this.isKw("ForEach") && this.isP("(", 1)) {
      this.next(); this.expectP("(");
      var src = this.expr(), idE = null;
      while (this.isP(",")) {
        this.next();
        var lab = null;
        if (this.isId() && this.isP(":", 1)) { lab = this.next().value; this.next(); }
        var v = this.expr();
        if (lab === "id") idE = v;
      }
      this.expectP(")");
      var open = this.pk();
      if (!this.isP("{")) throw SprigError("ForEach needs a block like { item in … }", t.line);
      var ps = this.closureHead(), body = [];
      while (!this.isP("}")) { this.eofCheck(open.line); body.push(this.viewItem()); }
      this.next();
      return { k: "foreach", src: src, params: ps, idE: idE, body: body, mods: this.modifiers(), line: t.line };
    }
    if (t.type !== "ident") throw SprigError("Expected a view (like Text or VStack) but found " + desc(t), t.line);
    var after = this.pk(1);
    if (after.type === "p" && ASSIGN[after.value]) throw SprigError("State can only change inside an action, like Button(\"Go\") { " + t.value + " " + after.value + " … }", t.line);
    this.next();
    var args = [];
    if (this.isP("(") && !this.pk().nl) args = this.args();
    var closures = [];
    if (this.isP("{")) {
      var hasAction = args.some(function (a) { return a.label === "action"; });
      if (t.value === "Button" && !hasAction) closures.push({ kind: "action", fn: this.closureLit() });
      else { var vc0 = this.viewClosure(); closures.push({ kind: "views", body: vc0.body, params: vc0.params }); }
      while (this.isId() && this.isP(":", 1) && this.isP("{", 2)) {
        var label = this.next().value; this.next();
        if (t.value === "Button" && label === "action") { closures.push({ kind: "action", fn: this.closureLit() }); continue; }
        var vc1 = this.viewClosure();
        closures.push({ label: label, kind: "views", body: vc1.body, params: vc1.params });
      }
    }
    var item = { k: "view", name: t.value, args: args, closures: closures, mods: this.modifiers(), line: t.line };
    if (this.isP("+") && !this.pk().nl) { var parts = [item]; while (this.isP("+") && !this.pk().nl) { this.next(); parts.push(this.viewItem()); } return { k: "concat", items: parts, line: t.line }; }
    return item;
  },

  viewClosure: function () {
    var line = this.pk().line, saved = this.noTrailing;
    this.noTrailing = false;
    var params = this.closureHead(), body = [];
    while (!this.isP("}")) { this.eofCheck(line); body.push(this.viewItem()); }
    this.next();
    this.noTrailing = saved;
    return { params: params, body: body };
  },
  modifiers: function () {
    var mods = [];
    while (this.isP(".") && this.isId(1)) {
      this.next();
      var t = this.next(), args = [], closure = null, slots = null;
      if (this.isP("(") && !this.pk().nl) args = this.args();
      if (this.isP("{") && !this.pk().nl) {
        if (ACTION_MODS[t.value]) closure = { kind: "action", fn: this.closureLit() };
        else { var mc = this.viewClosure(); closure = { kind: "views", body: mc.body, params: mc.params }; }
      }
      while (this.isId() && this.isP(":", 1) && this.isP("{", 2)) {
        var lab = this.next().value; this.next();
        var sc = this.viewClosure();
        (slots = slots || {})[lab] = { body: sc.body, params: sc.params };
      }
      mods.push({ name: t.value, args: args, closure: closure, slots: slots, line: t.line });
    }
    return mods;
  },

  closureHead: function () {
    this.expectP("{");
    var save = this.i;
    try { var names = this.tryClosureParams(); if (names) return names; } catch (e) { if (!e.sprig) throw e; }
    this.i = save;
    return [];
  },
  tryClosureParams: function () {
    if (this.isP("[")) this.skipBalanced("[", "]");
    var names = [];
    var one = function (p) { if (p.isP("$")) { p.next(); return "$" + p.expectIdent(); } return p.expectIdent(); };
    if (this.isP("(")) {
      this.next();
      while (!this.isP(")")) { names.push(one(this)); if (this.isP(":")) { this.next(); this.typeText(); } if (this.isP(",")) this.next(); else break; }
      this.expectP(")");
    } else if (this.isId() || this.isP("$")) {
      names.push(one(this));
      while (this.isP(",")) { this.next(); names.push(one(this)); }
    } else if (!this.isKw("in")) return null;
    if (this.isP("->")) { this.next(); this.typeText(); }
    if (this.isKw("in")) { this.next(); return names; }
    return null;
  },

  closureLit: function () {
    var line = this.pk().line, saved = this.noTrailing;
    this.noTrailing = false;
    var params = this.closureHead(), body = [];
    while (!this.isP("}")) { this.eofCheck(line); body.push(this.stmt()); }
    this.next();
    this.noTrailing = saved;
    return { k: "closure", params: params, body: body, line: line };
  },

  args: function () {
    this.expectP("(");
    var out = [];
    while (!this.isP(")")) {
      var label = null;
      if (this.isId() && this.isP(":", 1)) { label = this.next().value; this.next(); }
      out.push({ label: label, value: this.expr() });
      if (this.isP(",")) this.next(); else break;
    }
    this.expectP(")");
    return out;
  },

  stmtBlock: function () {
    var open = this.expectP("{"), body = [];
    while (!this.isP("}")) { this.eofCheck(open.line); body.push(this.stmt()); }
    this.next();
    return body;
  },

  conds: function () {
    var out = [];
    for (;;) {
      if ((this.isKw("let") || this.isKw("var")) && this.isId(1)) {
        this.next();
        var name = this.expectIdent(), line = this.pk().line;
        this.skipType();
        var e = null;
        if (this.isP("=")) { this.next(); e = this.expr(true); }
        out.push({ bind: name, e: e || { k: "id", name: name, line: line } });
      } else if (this.isKw("case")) {
        this.next();
        var pat = this.pattern(); this.expectP("=");
        out.push({ pat: pat, e: this.expr(true) });
      } else out.push({ e: this.expr(true) });
      if (this.isP(",")) this.next(); else break;
    }
    return out;
  },

  switchStmt: function (view) {
    var t = this.next();
    var subj = this.expr(true), open = this.expectP("{"), cases = [];
    while (!this.isP("}")) {
      this.eofCheck(open.line);
      var pats, where = null, ct = this.pk();
      if (this.isKw("case")) {
        this.next(); pats = [];
        for (;;) { pats.push(this.pattern()); if (this.isP(",")) this.next(); else break; }
        if (this.isKw("where")) { this.next(); where = this.expr(true); }
        this.expectP(":");
      } else if (this.isKw("default")) { this.next(); this.expectP(":"); pats = [{ k: "any" }]; }
      else if (this.isP("@")) { this.next(); this.expectIdent(); continue; }
      else throw SprigError("Expected “case” or “default” but found " + desc(ct), ct.line);
      var body = [];
      while (!this.isKw("case") && !this.isKw("default") && !this.isP("}")) { this.eofCheck(open.line); body.push(view ? this.viewItem() : this.stmt()); }
      cases.push({ pats: pats, where: where, body: body, line: ct.line });
    }
    this.next();
    return { k: "switch", subj: subj, cases: cases, line: t.line };
  },
  pattern: function () {
    if (this.isKw("_") && !this.isId(1)) { this.next(); return { k: "any" }; }
    if ((this.isKw("let") || this.isKw("var")) && this.isId(1) && !this.isP(".", 1)) {
      this.next();
      if (this.isP(".")) return this.enumPattern(true);
      return { k: "bindp", name: this.expectIdent() };
    }
    if ((this.isKw("let") || this.isKw("var")) && this.isP(".", 1)) { this.next(); return this.enumPattern(true); }
    if (this.isP(".") && this.isId(1) && this.isP("(", 2)) {
      var save = this.i;
      try { return this.enumPattern(false); } catch (e) { if (!e.sprig) throw e; this.i = save; }
    }
    var s = this.noTrailing; this.noTrailing = true;
    var e = this.binary(1);
    this.noTrailing = s;
    return { k: "val", e: e };
  },
  enumPattern: function (allLet) {
    this.expectP(".");
    var name = this.expectIdent(), binds = [];
    if (this.isP("(")) {
      this.next();
      while (!this.isP(")")) {
        if (this.isId() && this.isP(":", 1)) { this.next(); this.next(); }
        if (this.isKw("let") || this.isKw("var")) { this.next(); binds.push(this.expectIdent()); }
        else if (this.isKw("_")) { this.next(); binds.push(null); }
        else if (allLet && this.isId()) binds.push(this.next().value);
        else throw SprigError("Expected let in this case pattern", this.pk().line);
        if (this.isP(",")) this.next(); else break;
      }
      this.expectP(")");
    }
    return { k: "enumbind", name: name, binds: binds };
  },

  stmt: function () {
    var t = this.pk();
    if (this.isKw("if")) {
      this.next();
      var conds = this.conds(), then = this.stmtBlock(), els = null;
      if (this.isKw("else")) { this.next(); els = this.isKw("if") ? [this.stmt()] : this.stmtBlock(); }
      return { k: "if", conds: conds, then: then, els: els, line: t.line };
    }
    if (this.isKw("guard")) {
      this.next();
      var gc = this.conds(); this.expectKw("else");
      return { k: "guard", conds: gc, els: this.stmtBlock(), line: t.line };
    }
    if (this.isKw("switch")) return this.switchStmt(false);
    if (this.isKw("for")) {
      this.next();
      var names = [];
      if (this.isKw("case")) throw SprigError("for case isn’t supported", t.line);
      if (this.isP("(")) { this.next(); while (!this.isP(")")) { names.push(this.expectIdent()); if (this.isP(",")) this.next(); else break; } this.expectP(")"); }
      else names.push(this.expectIdent("a loop variable"));
      this.skipType();
      this.expectKw("in");
      var it = this.expr(true), wh = null;
      if (this.isKw("where")) { this.next(); wh = this.expr(true); }
      return { k: "for", names: names, it: it, where: wh, body: this.stmtBlock(), line: t.line };
    }
    if (this.isKw("while")) { this.next(); var wc = this.conds(); return { k: "while", conds: wc, body: this.stmtBlock(), line: t.line }; }
    if (this.isKw("repeat") && this.isP("{", 1)) { this.next(); var rb = this.stmtBlock(); this.expectKw("while"); return { k: "repeat", body: rb, cond: this.expr(), line: t.line }; }
    if (this.isKw("do") && this.isP("{", 1)) {
      this.next();
      var db = this.stmtBlock();
      while (this.isKw("catch")) { this.next(); while (!this.isP("{") && this.pk().type !== "eof") this.next(); this.stmtBlock(); }
      return { k: "block", body: db, line: t.line };
    }
    if (this.isKw("defer") && this.isP("{", 1)) { this.next(); this.stmtBlock(); return { k: "nop", line: t.line }; }
    if (this.isKw("fallthrough")) { this.next(); return { k: "nop", line: t.line }; }
    if (this.isKw("throw")) { this.next(); return { k: "throw", v: this.expr(), line: t.line }; }
    if ((this.isKw("let") || this.isKw("var")) && (this.isId(1) || this.isP("(", 1))) {
      var isLet = this.next().value === "let";
      if (this.isP("(")) {
        this.next(); var tn = [];
        while (!this.isP(")")) { tn.push(this.expectIdent()); if (this.isP(",")) this.next(); else break; }
        this.expectP(")"); this.expectP("=");
        return { k: "decl", names: tn, init: this.expr(), isLet: isLet, line: t.line };
      }
      var name = this.expectIdent(), init = null;
      this.skipType();
      if (this.isP("=")) { this.next(); init = this.expr(); }
      return { k: "decl", name: name, init: init, isLet: isLet, line: t.line };
    }
    if (this.isKw("return")) { this.next(); var rv = null; if (!this.isP("}") && !this.pk().nl && !this.isKw("case") && !this.isKw("default")) rv = this.expr(); return { k: "return", v: rv, line: t.line }; }
    if (this.isKw("break")) { this.next(); return { k: "break", line: t.line }; }
    if (this.isKw("continue")) { this.next(); return { k: "continue", line: t.line }; }
    if (this.isKw("withAnimation")) { this.next(); var wa = this.isP("(") ? this.args() : []; return { k: "anim", args: wa, body: this.stmtBlock(), line: t.line }; }
    var e = this.expr(), p = this.pk();
    if (p.type === "p" && ASSIGN[p.value]) {
      this.next();
      if (e.k !== "id" && e.k !== "mem" && e.k !== "idx" && e.k !== "force") throw SprigError("The left side of “" + p.value + "” has to be a variable", t.line);
      if (e.k === "force") e = e.e;
      return { k: "assign", target: e, op: p.value, v: this.expr(), line: t.line };
    }
    return { k: "expr", e: e, line: t.line };
  },

  expr: function (nt) { var s = this.noTrailing; this.noTrailing = !!nt; var e = this.ternary(); this.noTrailing = s; return e; },
  interp: function () {
    var e = this.expr(), spec = null, style = null;
    while (this.isP(",")) {
      this.next();
      var lab = this.expectIdent(); this.expectP(":");
      var v = this.expr();
      if (lab === "specifier") spec = v; else if (lab === "format") style = v;
    }
    if (this.pk().type !== "eof") throw SprigError("Unexpected " + desc(this.pk()) + " inside \\( … )", this.pk().line);
    return spec || style ? { k: "interp", e: e, spec: spec, style: style } : e;
  },
  ternary: function () {
    var c = this.binary(1);
    if (this.isP("?") && !this.pk().nl || (this.isP("?") && this.pk().nl)) {
      if (!this.isP("?")) return c;
      var t = this.next(); var a = this.ternary(); this.expectP(":"); var b = this.ternary();
      return { k: "tern", c: c, a: a, b: b, line: t.line };
    }
    return c;
  },
  binary: function (min) {
    var left = this.unary();
    for (;;) {
      var t = this.pk();
      if (t.type !== "p") break;
      var p = PREC[t.value];
      if (p === undefined || p < min) break;
      this.next();
      left = { k: "bin", op: t.value, l: left, r: this.binary(t.value === "??" ? p : p + 1), line: t.line };
    }
    return left;
  },
  unary: function () {
    while ((this.isKw("try") || this.isKw("await")) && !this.isP(":", 1)) { this.next(); if (this.isP("?") || this.isP("!")) this.next(); }
    if (this.isP("&")) this.next();
    if (this.isP("!") || this.isP("-")) { var t = this.next(); return { k: "un", op: t.value, e: this.unary(), line: t.line }; }
    return this.postfix();
  },
  postfix: function () {
    var e = this.primary();
    for (;;) {
      var t = this.pk();
      if (t.nl) break;
      if (this.isP(".") && this.isId(1)) { this.next(); e = { k: "mem", o: e, name: this.next().value, line: t.line }; continue; }
      if (this.isP(".") && this.pk(1).type === "num") { this.next(); e = { k: "idx", o: e, i: { k: "lit", v: this.next().value }, line: t.line }; continue; }
      if (this.isP("?.")) { this.next(); e = { k: "mem", o: e, name: this.expectIdent(), opt: true, line: t.line }; continue; }
      if (this.isP("!") && !this.isP("=", 1)) { this.next(); e = { k: "force", e: e, line: t.line }; continue; }
      if (this.isP("(")) { e = { k: "call", f: e, args: this.args(), line: t.line }; continue; }
      if (this.isP("[")) { this.next(); var ix = this.expr(); this.expectP("]"); e = { k: "idx", o: e, i: ix, line: t.line }; continue; }
      if ((this.isKw("as") || this.isKw("is")) && !this.isP(":", 1)) {
        var kw = this.next().value;
        if (this.isP("?") || this.isP("!")) this.next();
        this.typeText();
        if (kw === "is") e = { k: "lit", v: true };
        continue;
      }
      if (this.isP("{") && !this.noTrailing && (e.k === "mem" || e.k === "call" || (e.k === "id" && /^[a-z]/.test(e.name) && e.name !== "self"))) {
        var fn = this.closureLit();
        if (e.k === "call") e.args.push({ label: null, value: fn });
        else e = { k: "call", f: e, args: [{ label: null, value: fn }], line: t.line };
        while (this.isId() && this.isP(":", 1) && this.isP("{", 2) && !this.pk().nl) { var lb = this.next().value; this.next(); e.args.push({ label: lb, value: this.closureLit() }); }
        continue;
      }
      break;
    }
    return e;
  },
  primary: function () {
    var t = this.next();
    if (t.type === "num") return { k: "lit", v: t.value };
    if (t.type === "str") {
      return { k: "str", line: t.line, parts: t.value.map(function (p) { return typeof p === "string" ? p : new Parser(p.src, p.line - 1).interp(); }) };
    }
    if (t.type === "ident") {
      if (t.value === "true") return { k: "lit", v: true };
      if (t.value === "false") return { k: "lit", v: false };
      if (t.value === "nil") return { k: "lit", v: null };
      return { k: "id", name: t.value, line: t.line };
    }
    if (t.type === "p") {
      switch (t.value) {
        case "$": {
          var n = this.next();
          if (n.type === "num") return { k: "id", name: "$" + n.value, line: t.line };
          if (n.type !== "ident") throw SprigError("Expected a state name after “$”", t.line);
          var path = [];
          for (;;) {
            if (this.pk().nl) break;
            if (this.isP(".") && this.isId(1)) { this.next(); path.push({ mem: this.next().value }); continue; }
            if (this.isP("[")) { this.next(); path.push({ idx: this.expr() }); this.expectP("]"); continue; }
            break;
          }
          return { k: "bind", name: n.value, path: path, line: t.line };
        }
        case ".": {
          var nm = this.next();
          if (nm.type !== "ident") throw SprigError("Expected a name after “.”", t.line);
          var en = { k: "enum", name: nm.value, args: [], line: t.line };
          if (this.isP("(") && !this.pk().nl) en.args = this.args();
          return en;
        }
        case "\\": {
          var kp = [];
          if (this.isId()) this.next();
          while (this.isP(".") && this.isId(1)) { this.next(); kp.push(this.next().value); }
          return { k: "keypath", path: kp };
        }
        case "(": {
          var e = this.expr();
          if (this.isP(",")) { var items = [e]; while (this.isP(",")) { this.next(); if (this.isId() && this.isP(":", 1)) { this.next(); this.next(); } items.push(this.expr()); } this.expectP(")"); return { k: "arr", items: items }; }
          this.expectP(")"); return e;
        }
        case "[": return this.collection();
        case "{": this.i--; return this.closureLit();
        case "#": { var dn = this.expectIdent(); if (this.isP("(")) this.args(); return { k: "lit", v: dn === "line" ? t.line : null }; }
      }
    }
    throw SprigError("Unexpected " + desc(t), t.line);
  },
  collection: function () {
    var items = [], dict = null;
    if (this.isP(":") && this.isP("]", 1)) { this.next(); this.next(); return { k: "dict", entries: [] }; }
    while (!this.isP("]")) {
      var a = this.expr();
      if (this.isP(":")) { this.next(); (dict = dict || []).push([a, this.expr()]); }
      else items.push(a);
      if (this.isP(",")) this.next(); else break;
    }
    this.expectP("]");
    return dict ? { k: "dict", entries: dict } : { k: "arr", items: items };
  }
};

/* ---------------- Values ---------------- */
function K(v, k) { return v !== null && typeof v === "object" && v.__k === k; }
var isEnum = function (v) { return K(v, "enum"); }, isClosure = function (v) { return K(v, "closure"); },
    isBinding = function (v) { return K(v, "binding"); }, isRange = function (v) { return K(v, "range"); },
    isViews = function (v) { return K(v, "views"); }, isInst = function (v) { return K(v, "struct") || K(v, "object"); };
function isDict(v) { return v !== null && typeof v === "object" && !Array.isArray(v) && v.__k === undefined; }
function mkEnum(name, args, etype) { var e = { __k: "enum", name: name, args: args || null }; if (etype) Object.defineProperty(e, "etype", { value: etype }); return e; }
function mkDate(t) { return { __k: "date", t: t }; }

function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (v !== null && typeof v === "object") {
    if (v.__k === "struct" && !v.store) { var f = {}; for (var k in v.f) f[k] = clone(v.f[k]); return { __k: "struct", type: v.type, f: f }; }
    if (v.__k === undefined) { var o = {}; for (var k2 in v) o[k2] = clone(v[k2]); return o; }
  }
  return v;
}

function formatDate(t, args) {
  var d = new Date(t), ds = argL(args, "date"), ts = argL(args, "time"), o = {};
  var labeled = ds !== undefined || ts !== undefined;
  var dn = isEnum(ds) ? ds.name : (labeled ? "omitted" : "numeric"), tn = isEnum(ts) ? ts.name : (labeled ? "omitted" : "shortened");
  if (dn === "numeric") { o.year = "numeric"; o.month = "numeric"; o.day = "numeric"; }
  else if (dn === "abbreviated") { o.year = "numeric"; o.month = "short"; o.day = "numeric"; }
  else if (dn === "long") { o.year = "numeric"; o.month = "long"; o.day = "numeric"; }
  else if (dn === "complete") { o.weekday = "long"; o.year = "numeric"; o.month = "long"; o.day = "numeric"; }
  if (tn === "shortened") { o.hour = "numeric"; o.minute = "2-digit"; }
  else if (tn === "standard" || tn === "complete") { o.hour = "numeric"; o.minute = "2-digit"; o.second = "2-digit"; }
  try { return new Intl.DateTimeFormat(undefined, o).format(d); } catch (e) { return d.toLocaleString(); }
}
function relativeDate(t) {
  var s = (t - Date.now()) / 1000, a = Math.abs(s), u = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]];
  for (var i = 0; i < u.length; i++) if (a >= u[i][1] || i === u.length - 1) {
    try { return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(Math.round(s / u[i][1]), u[i][0]); } catch (e) { return Math.round(s / u[i][1]) + " " + u[i][0] + "s"; }
  }
}
function sprintf(spec, vals) {
  var i = 0;
  return String(spec).replace(/%(0?\d*)(?:\.(\d+))?(l{0,2}[dfisx@%gu])/g, function (m, w, p, c) {
    c = c.replace(/l/g, "");
    if (c === "%") return "%";
    var v = vals[i++], s;
    if (c === "f" || c === "g") s = Number(v).toFixed(p === undefined ? 6 : +p);
    else if (c === "d" || c === "i" || c === "u") s = String(Math.trunc(Number(v)));
    else if (c === "x") s = Math.trunc(Number(v)).toString(16);
    else s = fmt(v);
    if (w && s.length < +w) s = (w.charAt(0) === "0" ? "0" : " ").repeat(+w - s.length) + s;
    return s;
  });
}

function fmt(v, nested) {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "number") { if (!isFinite(v)) return isNaN(v) ? "nan" : (v > 0 ? "inf" : "-inf"); return String(Number.isInteger(v) ? v : +v.toFixed(10)); }
  if (typeof v === "string") return nested ? JSON.stringify(v) : v;
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return "[" + v.map(function (x) { return fmt(x, true); }).join(", ") + "]";
  if (isEnum(v)) return v.args ? v.name + "(" + v.args.map(function (a) { return (a.label ? a.label + ": " : "") + fmt(a.value, true); }).join(", ") + ")" : (v.etype ? v.name : "." + v.name);
  if (isRange(v)) return fmt(v.lo) + (v.incl ? "..." : "..<") + fmt(v.hi);
  if (isBinding(v)) return fmt(v.get(), nested);
  if (K(v, "date")) return formatDate(v.t, null);
  if (K(v, "struct")) return v.type.name + "(" + Object.keys(v.f).map(function (k) { return k + ": " + fmt(v.f[k], true); }).join(", ") + ")";
  if (K(v, "object")) return v.type.name;
  if (K(v, "type")) return v.def.name;
  if (typeof v === "function" || isClosure(v)) return "(function)";
  if (v.__k) return "(" + v.__k + ")";
  var ks = Object.keys(v);
  return ks.length ? "[" + ks.map(function (k) { return JSON.stringify(k) + ": " + fmt(v[k], true); }).join(", ") + "]" : "[:]";
}
function eq(a, b) {
  if (a === b) return true;
  if (a === undefined) a = null; if (b === undefined) b = null;
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every(function (x, i) { return eq(x, b[i]); });
  if (isEnum(a) && isEnum(b)) return a.name === b.name && eq(a.args, b.args);
  if (K(a, "date") && K(b, "date")) return a.t === b.t;
  if (K(a, "object") || K(b, "object")) return false;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    var ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(function (k) { return eq(a[k], b[k]); });
  }
  return false;
}
function typeName(v) {
  if (v === null || v === undefined) return "nil";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "string") return "a string";
  if (typeof v === "number") return "a number";
  if (typeof v === "boolean") return "a Bool";
  if (isEnum(v)) return "." + v.name;
  if (isRange(v)) return "a range";
  if (isInst(v)) return "a " + v.type.name;
  if (K(v, "type")) return "the type " + v.def.name;
  if (K(v, "date")) return "a Date";
  if (isClosure(v) || typeof v === "function") return "a function";
  if (v.__k) return "a " + v.__k;
  return "a dictionary";
}
function truthy(v) { return !(v === false || v === null || v === undefined || v === 0 || v === ""); }
function posArg(args, i) { if (!args) return undefined; var k = 0; for (var j = 0; j < args.length; j++) if (!args[j].label) { if (k === i) return args[j].value; k++; } return undefined; }
function argL(args, l) { if (!args) return undefined; for (var j = 0; j < args.length; j++) if (args[j].label === l) return args[j].value; return undefined; }
function toArray(v, line) {
  if (Array.isArray(v)) return v.slice();
  if (isRange(v)) {
    var end = v.incl ? v.hi + 1 : v.hi;
    if (end - v.lo > 100000) throw SprigError("That range is too big to loop over", line);
    var r = []; for (var i = v.lo; i < end; i++) r.push(i); return r;
  }
  if (typeof v === "number") return toArray({ __k: "range", lo: 0, hi: v, incl: false }, line);
  if (typeof v === "string") return Array.from(v);
  if (isDict(v)) return Object.keys(v).map(function (k) { return { key: k, value: v[k] }; });
  throw SprigError("Can’t loop over " + typeName(v), line);
}
function destructure(v, n) {
  if (isDict(v) && hasOwn(v, "offset") && hasOwn(v, "element")) return [v.offset, v.element];
  if (isDict(v) && hasOwn(v, "key") && hasOwn(v, "value")) return [v.key, v.value];
  if (Array.isArray(v)) return v;
  return [v];
}
function cmp(a, b) { if (K(a, "date") && K(b, "date")) { a = a.t; b = b.t; } return a < b ? -1 : a > b ? 1 : 0; }

function Env(parent) { this.vars = new Map(); this.parent = parent || null; this.consts = null; }
Env.prototype.find = function (n) { var e = this; while (e) { if (e.vars.has(n)) return e; e = e.parent; } return null; };
function Signal(kind, v) { this.kind = kind; this.v = v; }

/* Members of a struct, class instance or enum value, visible as bare names inside its methods */
function FieldMap(self, app) { this.s = self; this.app = app; }
FieldMap.prototype.has = function (n) {
  var s = this.s;
  if (n === "self") return true;
  if (s.store && (hasOwn(s.store, n) || (n.charAt(0) === "_" && hasOwn(s.store, n.slice(1))))) return true;
  if (s.f && hasOwn(s.f, n)) return true;
  if (n === "rawValue" && isEnum(s)) return true;
  var td = this.app.typeOfValue(s);
  return !!(td && (td.computed[n] || td.methods[n]));
};
FieldMap.prototype.get = function (n) {
  var s = this.s;
  if (n === "self") return s;
  if (s.store && hasOwn(s.store, n)) return s.store[n];
  if (s.f && hasOwn(s.f, n)) return s.f[n];
  if (s.store && n.charAt(0) === "_" && hasOwn(s.store, n.slice(1))) return s.store[n.slice(1)];
  return this.app.getMember(s, n, null);
};
FieldMap.prototype.set = function (n, v) {
  var s = this.s;
  if (n.charAt(0) === "_" && s.store && hasOwn(s.store, n.slice(1))) { if (s.fresh) s.store[n.slice(1)] = v; return; }
  if (n === "self") { if (isInst(s) && isInst(v)) for (var k in v.f) s.f[k] = v.f[k]; return; }
  this.app.setField(s, n, v, null);
};

var COLORS = { red: "#ff3b30", orange: "#ff9500", yellow: "#ffcc00", green: "#34c759", mint: "#00c7be", teal: "#30b0c7", cyan: "#32ade6", blue: "#007aff", indigo: "#5856d6", purple: "#af52de", pink: "#ff2d55", brown: "#a2845e", gray: "#8e8e93", grey: "#8e8e93", black: "#000000", white: "#ffffff", clear: "transparent", primary: "var(--sp-fg)", secondary: "var(--sp-fg2)", accentColor: "var(--sp-accent)", accent: "var(--sp-accent)" };
var MATERIALS = { ultraThinMaterial: .45, thinMaterial: .6, regularMaterial: .78, thickMaterial: .9, ultraThickMaterial: .97, bar: .85 };
var FONTS = { largeTitle: [34, 400], title: [28, 400], title2: [22, 400], title3: [20, 400], headline: [17, 600], body: [17, 400], callout: [16, 400], subheadline: [15, 400], footnote: [13, 400], caption: [12, 400], caption2: [11, 400] };
var WEIGHTS = { ultraLight: 100, thin: 200, light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800, black: 900 };
var DESIGNS = { rounded: 'ui-rounded,"SF Pro Rounded","Nunito","Varela Round",system-ui,sans-serif', monospaced: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace', serif: 'ui-serif,"New York",Georgia,serif', "default": "" };
var SF_MAP = {"heart":"heart","heart.slash":"heart-break","star":"star","star.leadinghalf.filled":"star-half","house":"house","gear":"gear","gearshape":"gear-six","trash":"trash","person":"user","person.circle":"user-circle","person.2":"users","person.3":"users-three","person.crop.circle":"user-circle","person.badge.plus":"user-plus","checkmark":"check","checkmark.circle":"check-circle","checkmark.square":"check-square","checkmark.seal":"seal-check","xmark":"x","xmark.circle":"x-circle","xmark.square":"x-square","plus":"plus","minus":"minus","plus.circle":"plus-circle","minus.circle":"minus-circle","plus.square":"plus-square","multiply":"x","divide":"divide","equal":"equals","magnifyingglass":"magnifying-glass","bell":"bell","bell.slash":"bell-slash","envelope":"envelope","envelope.open":"envelope-open","paperplane":"paper-plane-tilt","tray":"tray","archivebox":"archive","bookmark":"bookmark-simple","flag":"flag","lock":"lock","lock.open":"lock-open","key":"key","shield":"shield","checkmark.shield":"shield-check","calendar":"calendar-blank","clock":"clock","alarm":"alarm","timer":"timer","stopwatch":"timer","hourglass":"hourglass","cart":"shopping-cart","bag":"bag","basket":"basket","gift":"gift","creditcard":"credit-card","dollarsign.circle":"currency-circle-dollar","banknote":"money","tag":"tag","camera":"camera","photo":"image","photo.on.rectangle":"images","video":"video-camera","film":"film-strip","music.note":"music-note","music.note.list":"playlist","headphones":"headphones","mic":"microphone","mic.slash":"microphone-slash","speaker.wave.2":"speaker-high","speaker.slash":"speaker-slash","play":"play","pause":"pause","stop":"stop","forward":"fast-forward","backward":"rewind","play.circle":"play-circle","pause.circle":"pause-circle","shuffle":"shuffle","repeat":"repeat","phone":"phone","phone.down":"phone-x","message":"chat-circle","bubble.left":"chat-circle","bubble.right":"chat-circle","bubble.left.and.bubble.right":"chats","quote.bubble":"quotes","at":"at","link":"link","paperclip":"paperclip","square.and.arrow.up":"export","square.and.arrow.down":"download-simple","arrow.down.circle":"arrow-circle-down","icloud":"cloud","icloud.and.arrow.down":"cloud-arrow-down","square.and.pencil":"note-pencil","pencil":"pencil-simple","pencil.circle":"pencil-circle","eraser":"eraser","scissors":"scissors","doc":"file","doc.text":"file-text","doc.on.doc":"copy","folder":"folder","folder.badge.plus":"folder-plus","book":"book-open","book.closed":"book","books.vertical":"books","newspaper":"newspaper","graduationcap":"graduation-cap","briefcase":"briefcase","building.2":"buildings","building.columns":"bank","globe":"globe","map":"map-trifold","location":"navigation-arrow","mappin":"map-pin","mappin.and.ellipse":"map-pin","signpost.right":"signpost","house.circle":"house-line","sun.max":"sun","sun.min":"sun-dim","sunrise":"sun-horizon","moon":"moon","moon.stars":"moon-stars","cloud":"cloud","cloud.rain":"cloud-rain","cloud.sun":"cloud-sun","cloud.bolt":"cloud-lightning","cloud.snow":"cloud-snow","cloud.fog":"cloud-fog","snowflake":"snowflake","wind":"wind","thermometer":"thermometer","umbrella":"umbrella","bolt":"lightning","flame":"fire","drop":"drop","leaf":"leaf","tree":"tree","sparkles":"sparkle","sparkle":"sparkle","info.circle":"info","info":"info","questionmark.circle":"question","questionmark":"question","exclamationmark.triangle":"warning","exclamationmark.circle":"warning-circle","exclamationmark.octagon":"warning-octagon","nosign":"prohibit","list.bullet":"list-bullets","list.number":"list-numbers","list.dash":"list-dashes","checklist":"list-checks","line.3.horizontal":"list","line.3.horizontal.decrease":"funnel","ellipsis":"dots-three","ellipsis.circle":"dots-three-circle","square.grid.2x2":"squares-four","rectangle.grid.1x2":"rows","slider.horizontal.3":"sliders-horizontal","switch.2":"toggle-left","arrow.right":"arrow-right","arrow.left":"arrow-left","arrow.up":"arrow-up","arrow.down":"arrow-down","arrow.up.right":"arrow-up-right","arrow.down.left":"arrow-down-left","arrow.up.left":"arrow-up-left","arrow.down.right":"arrow-down-right","arrow.right.circle":"arrow-circle-right","arrow.left.circle":"arrow-circle-left","arrow.up.circle":"arrow-circle-up","arrow.clockwise":"arrow-clockwise","arrow.counterclockwise":"arrow-counter-clockwise","arrow.triangle.2.circlepath":"arrows-clockwise","arrow.2.squarepath":"arrows-clockwise","arrow.left.arrow.right":"arrows-left-right","arrow.up.arrow.down":"arrows-down-up","arrow.uturn.backward":"arrow-u-up-left","arrow.uturn.forward":"arrow-u-up-right","arrow.up.and.down.and.arrow.left.and.right":"arrows-out-cardinal","arrow.up.left.and.arrow.down.right":"arrows-out","chevron.right":"caret-right","chevron.left":"caret-left","chevron.up":"caret-up","chevron.down":"caret-down","chevron.up.chevron.down":"caret-up-down","chevron.right.circle":"caret-circle-right","chevron.left.circle":"caret-circle-left","eye":"eye","eye.slash":"eye-slash","hand.thumbsup":"thumbs-up","hand.thumbsdown":"thumbs-down","hand.wave":"hand-waving","hand.raised":"hand","hand.tap":"hand-tap","hand.point.up":"hand-pointing","face.smiling":"smiley","cup.and.saucer":"coffee","fork.knife":"fork-knife","wineglass":"wine","birthday.cake":"cake","carrot":"carrot","car":"car","bus":"bus","tram":"train","airplane":"airplane","bicycle":"bicycle","sailboat":"sailboat","fuelpump":"gas-pump","figure.walk":"person-simple-walk","figure.run":"person-simple-run","figure.wave":"person-arms-spread","dumbbell":"barbell","sportscourt":"court-basketball","soccerball":"soccer-ball","basketball":"basketball","football":"football","tennisball":"tennis-ball","trophy":"trophy","medal":"medal","crown":"crown","rosette":"seal","cross":"first-aid","cross.case":"first-aid-kit","pills":"pill","stethoscope":"stethoscope","syringe":"syringe","brain":"brain","brain.head.profile":"head-circuit","lungs":"heartbeat","waveform.path.ecg":"heartbeat","bed.double":"bed","pawprint":"paw-print","hare":"rabbit","bird":"bird","fish":"fish","ant":"bug","ladybug":"bug-beetle","atom":"atom","flask":"flask","testtube.2":"test-tube","dna":"dna","microbe":"virus","gamecontroller":"game-controller","dice":"dice-five","die.face.5":"dice-five","puzzlepiece":"puzzle-piece","tv":"television","desktopcomputer":"desktop","laptopcomputer":"laptop","iphone":"device-mobile","ipad":"device-tablet","applewatch":"watch","keyboard":"keyboard","printer":"printer","cpu":"cpu","memorychip":"memory","externaldrive":"hard-drive","server.rack":"hard-drives","wifi":"wifi-high","wifi.slash":"wifi-slash","antenna.radiowaves.left.and.right":"broadcast","network":"graph","battery.100":"battery-full","battery.50":"battery-medium","battery.25":"battery-low","battery.0":"battery-empty","bolt.horizontal":"plug","power":"power","lightbulb":"lightbulb","flashlight.on.fill":"flashlight","qrcode":"qr-code","barcode":"barcode","chart.bar":"chart-bar","chart.line.uptrend.xyaxis":"chart-line-up","chart.line.downtrend.xyaxis":"chart-line-down","chart.pie":"chart-pie","chart.xyaxis.line":"chart-line","percent":"percent","number":"hash","textformat":"text-aa","bold":"text-b","italic":"text-italic","underline":"text-underline","textformat.size":"text-aa","text.alignleft":"text-align-left","text.aligncenter":"text-align-center","text.alignright":"text-align-right","paintbrush":"paint-brush","paintpalette":"palette","wand.and.stars":"magic-wand","hammer":"hammer","wrench":"wrench","wrench.and.screwdriver":"toolbox","screwdriver":"screwdriver","pin":"push-pin","pin.slash":"push-pin-slash","circle":"circle","square":"square","triangle":"triangle","diamond":"diamond","hexagon":"hexagon","octagon":"octagon","seal":"seal","app":"app-window","rectangle":"rectangle","capsule":"pill","circle.grid.3x3":"dots-nine","square.stack":"stack","square.on.square":"copy","rectangle.portrait.and.arrow.right":"sign-out","person.crop.circle.badge.plus":"user-circle-plus","bubble.left.fill":"chat-circle","envelope.badge":"envelope-simple","house.lodge":"house-simple","storefront":"storefront","cart.badge.plus":"shopping-cart-simple","rocket":"rocket","airplane.departure":"airplane-takeoff","airplane.arrival":"airplane-landing","calendar.badge.plus":"calendar-plus","clock.arrow.circlepath":"clock-counter-clockwise","bookmark.circle":"bookmark","heart.circle":"heart","star.circle":"star","flag.checkered":"flag-checkered","map.circle":"map-trifold","location.circle":"navigation-arrow","globe.americas":"globe-hemisphere-west","globe.europe.africa":"globe-hemisphere-east","signature":"signature","scribble":"scribble","lasso":"lasso","target":"target","scope":"crosshair"};
var ICONS = { l: {}, p: {} };
function dashed(n) { return String(n).replace(/\./g, "-"); }
function resolveSF(name) {
  name = String(name);
  if (SF_MAP[name] && ICONS.p[SF_MAP[name]] !== undefined) return ["p", SF_MAP[name]];
  var fill = /\.fill$/.test(name), base = fill ? name.slice(0, -5) : name, pn = SF_MAP[base], c = [];
  if (pn) { c.push(["p", fill ? pn + "-fill" : pn]); if (fill) c.push(["p", pn]); }
  if (fill) c.push(["p", dashed(base) + "-fill"]);
  c.push(["p", dashed(base)], ["l", dashed(base)]);
  for (var i = 0; i < c.length; i++) if (ICONS[c[i][0]][c[i][1]] !== undefined) return c[i];
  return null;
}
function iconRef(args) {
  var sys = argL(args, "systemName"); if (sys === undefined) sys = argL(args, "systemImage");
  if (sys !== undefined) return { ref: resolveSF(sys), name: String(sys) };
  var lu = argL(args, "lucide");
  if (lu !== undefined) return { ref: ICONS.l[lu] !== undefined ? ["l", String(lu)] : null, name: String(lu) };
  var ph = argL(args, "phosphor");
  if (ph !== undefined) {
    var w = argL(args, "weight"), pn = String(ph) + (isEnum(w) && w.name === "fill" && !/-fill$/.test(ph) ? "-fill" : "");
    return { ref: ICONS.p[pn] !== undefined ? ["p", pn] : null, name: pn };
  }
  return null;
}
function iconSVG(ref) {
  if (ref[0] === "l") return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS.l[ref[1]] + "</svg>";
  return '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">' + ICONS.p[ref[1]] + "</svg>";
}
function iconKeysFor(str) {
  var out = [], seen = {};
  function add(r) { if (r && ICONS[r[0]][r[1]] !== undefined && !seen[r.join(":")]) { seen[r.join(":")] = 1; out.push(r); } }
  add(resolveSF(str)); add(["l", str]); add(["p", str]); add(["p", str + "-fill"]);
  var fill = /\.fill$/.test(str), base = fill ? str.slice(0, -5) : str;
  if (SF_MAP[base]) add(["p", SF_MAP[base]]);
  return out;
}



/* ---------------- Builtins ---------------- */
function makeBuiltins(app) {
  var env = new Env(null);
  function def(name, f, props) { f.props = props || null; f.__name = name; env.vars.set(name, f); }
  function A(args, i) { return posArg(args, i); }
  function numArg(args, line, name) { var v = A(args, 0); if (typeof v !== "number") throw SprigError(name + "() needs a number", line); return v; }
  function spread(args) { var vs = args.map(function (a) { return a.value; }); return vs.length === 1 && (Array.isArray(vs[0]) || isRange(vs[0])) ? toArray(vs[0]) : vs; }
  function rangeLoHi(r, line, who) {
    if (isRange(r)) return [r.lo, r.incl ? r.hi : r.hi - 1];
    if (Array.isArray(r) && r.length) return null;
    throw SprigError(who + " needs a range, like in: 1...6", line);
  }
  def("print", function (args) { console.log.apply(console, args.map(function (a) { return fmt(a.value); })); });
  def("min", function (args) { var v = spread(args); return v.slice().sort(cmp)[0]; });
  def("max", function (args) { var v = spread(args); return v.slice().sort(cmp)[v.length - 1]; });
  def("abs", function (a, l) { return Math.abs(numArg(a, l, "abs")); });
  def("round", function (a, l) { return Math.round(numArg(a, l, "round")); });
  def("floor", function (a, l) { return Math.floor(numArg(a, l, "floor")); });
  def("ceil", function (a, l) { return Math.ceil(numArg(a, l, "ceil")); });
  def("sqrt", function (a, l) { return Math.sqrt(numArg(a, l, "sqrt")); });
  def("sin", function (a, l) { return Math.sin(numArg(a, l, "sin")); });
  def("cos", function (a, l) { return Math.cos(numArg(a, l, "cos")); });
  def("pow", function (a) { return Math.pow(A(a, 0), A(a, 1)); });
  def("String", function (a) {
    var f = argL(a, "format");
    if (f !== undefined) return sprintf(f, a.filter(function (x) { return x.label !== "format"; }).map(function (x) { return x.value; }));
    var v = A(a, 0); if (v === undefined) v = argL(a, "describing"); if (v === undefined) v = argL(a, "reflecting");
    return Array.isArray(v) && v.every(function (c) { return typeof c === "string"; }) && argL(a, "describing") === undefined ? v.join("") : fmt(v);
  });
  def("Int", function (a, l) {
    var v = A(a, 0);
    if (v === undefined) return 0;
    if (typeof v === "string") { var n = parseInt(v, 10); return isNaN(n) || !/^\s*-?\d+\s*$/.test(v) ? null : n; }
    if (typeof v === "number") return Math.trunc(v);
    if (typeof v === "boolean") return v ? 1 : 0;
    throw SprigError("Int() can’t convert " + typeName(v), l);
  }, {
    random: function (a, l) { var r = argL(a, "in"); var lh = rangeLoHi(r, l, "Int.random"); if (!lh) return r[Math.floor(Math.random() * r.length)]; return lh[0] + Math.floor(Math.random() * (lh[1] - lh[0] + 1)); },
    max: Number.MAX_SAFE_INTEGER, min: Number.MIN_SAFE_INTEGER
  });
  def("Double", function (a, l) {
    var v = A(a, 0);
    if (v === undefined) return 0;
    if (typeof v === "string") { var n = Number(v.trim()); return v.trim() === "" || isNaN(n) ? null : n; }
    if (typeof v === "number") return v;
    throw SprigError("Double() can’t convert " + typeName(v), l);
  }, {
    random: function (a, l) { var r = argL(a, "in"); if (!isRange(r)) throw SprigError("Double.random needs a range, like in: 0...1", l); return r.lo + Math.random() * (r.hi - r.lo); },
    pi: Math.PI, infinity: Infinity
  });
  env.vars.set("Float", env.vars.get("Double"));
  env.vars.set("CGFloat", env.vars.get("Double"));
  def("Bool", function (a) { return truthy(A(a, 0)); }, { random: function () { return Math.random() < 0.5; } });
  def("Array", function (a, l) { var v = A(a, 0); return v === undefined ? [] : toArray(v, l); });
  def("Set", function (a, l) { var v = A(a, 0), out = []; if (v !== undefined) toArray(v, l).forEach(function (x) { if (!out.some(function (y) { return eq(x, y); })) out.push(x); }); return out; });
  def("UUID", function () {
    var h = "0123456789ABCDEF", s = "";
    for (var i = 0; i < 32; i++) s += h[Math.floor(Math.random() * 16)];
    return s.slice(0, 8) + "-" + s.slice(8, 12) + "-4" + s.slice(13, 16) + "-" + s.slice(16, 20) + "-" + s.slice(20);
  });
  def("State", function (a) { var v = argL(a, "initialValue"); if (v === undefined) v = argL(a, "wrappedValue"); return v === undefined ? A(a, 0) : v; });
  def("stride", function (a, l) {
    var from = argL(a, "from"), to = argL(a, "to"), thr = argL(a, "through"), by = argL(a, "by") || 1, out = [];
    if (by === 0) throw SprigError("stride(by:) can’t be 0", l);
    var end = to !== undefined ? to : thr, incl = to === undefined;
    for (var x = from; by > 0 ? (incl ? x <= end : x < end) : (incl ? x >= end : x > end); x += by) { out.push(x); if (out.length > 100000) throw SprigError("That stride is too long", l); }
    return out;
  });
  def("zip", function (a, l) { var x = toArray(A(a, 0), l), y = toArray(A(a, 1), l), out = []; for (var i = 0; i < Math.min(x.length, y.length); i++) out.push([x[i], y[i]]); return out; });
  var dateProps = {};
  Object.defineProperty(dateProps, "now", { get: function () { return mkDate(Date.now()); }, enumerable: true });
  def("Date", function (a) {
    var s = argL(a, "timeIntervalSince1970"); if (s !== undefined) return mkDate(s * 1000);
    var sn = argL(a, "timeIntervalSinceNow"); if (sn !== undefined) return mkDate(Date.now() + sn * 1000);
    return mkDate(Date.now());
  }, dateProps);
  var colorProps = {};
  Object.keys(COLORS).forEach(function (c) { colorProps[c] = mkEnum(c); });
  def("Color", function (a, l) {
    var hex = argL(a, "hex"); if (hex !== undefined) return String(hex);
    var r = argL(a, "red"), g = argL(a, "green"), b = argL(a, "blue");
    if (r !== undefined) return "rgb(" + Math.round(r * 255) + " " + Math.round(g * 255) + " " + Math.round(b * 255) + ")";
    var h = argL(a, "hue");
    if (h !== undefined) { var sat = argL(a, "saturation") || 0, br = argL(a, "brightness") || 0, li = br * (1 - sat / 2), sl = li === 0 || li === 1 ? 0 : (br - li) / Math.min(li, 1 - li); return "hsl(" + h * 360 + " " + sl * 100 + "% " + li * 100 + "%)"; }
    var w = argL(a, "white"); if (w !== undefined) return "rgb(" + Math.round(w * 255) + " " + Math.round(w * 255) + " " + Math.round(w * 255) + ")";
    var v = A(a, 0); if (v !== undefined) return v;
    throw SprigError("Color() needs hex: or red:green:blue:", l);
  }, colorProps);
  function zeroProps(kind) { var p = {}; Object.defineProperty(p, "zero", { get: function () { return kind === "size" ? { width: 0, height: 0 } : kind === "point" ? { x: 0, y: 0 } : { x: 0, y: 0, width: 0, height: 0 }; }, enumerable: true }); return p; }
  def("CGSize", function (a) { return { width: argL(a, "width") || 0, height: argL(a, "height") || 0 }; }, zeroProps("size"));
  def("CGPoint", function (a) { return { x: argL(a, "x") || 0, y: argL(a, "y") || 0 }; }, zeroProps("point"));
  def("CGRect", function (a) { return { x: argL(a, "x") || 0, y: argL(a, "y") || 0, width: argL(a, "width") || 0, height: argL(a, "height") || 0 }; }, zeroProps("rect"));
  def("URL", function (a) { var u = argL(a, "string"); return u === undefined ? A(a, 0) : u; });
  def("AnyView", function (a) { return A(a, 0); });
  def("IndexSet", function (a) { var n = argL(a, "integer"); return n === undefined ? [] : [n]; });
  def("GridItem", function (a) { return { __k: "griditem", size: A(a, 0) || mkEnum("flexible"), spacing: argL(a, "spacing"), alignment: argL(a, "alignment") }; });
  def("DragGesture", function (a) { var m = argL(a, "minimumDistance"); return { __k: "gesture", kind: "drag", min: m === undefined ? 10 : m }; });
  def("TapGesture", function (a) { return { __k: "gesture", kind: "tap", count: argL(a, "count") || 1 }; });
  def("LongPressGesture", function (a) { var d = argL(a, "minimumDuration"); return { __k: "gesture", kind: "long", dur: d === undefined ? 0.5 : d }; });
  ["MagnifyGesture", "MagnificationGesture", "RotationGesture", "RotateGesture", "SpatialTapGesture"].forEach(function (n) { def(n, function () { return { __k: "gesture", kind: "none", name: n }; }); });
  def("Timer", function () { return null; }, {
    publish: function (a) { return { __k: "timer", every: argL(a, "every") || 1 }; },
    scheduledTimer: function (a) {
      var every = argL(a, "withTimeInterval") || argL(a, "timeInterval") || 1, rep = truthy(argL(a, "repeats")), fn = null;
      a.forEach(function (x) { if (isClosure(x.value)) fn = x.value; });
      var h = { __k: "jstimer", id: null }; h.id = app.startJsTimer(fn, every, rep, h); return h;
    }
  });
  var mainQ = { __k: "queue" };
  def("DispatchQueue", function () { return mainQ; }, { main: mainQ, global: function () { return mainQ; } });
  def("Task", function (a) { var fn = null; a.forEach(function (x) { if (isClosure(x.value)) fn = x.value; }); if (fn) app.startJsTimer(fn, 0, false, null); return null; }, { sleep: function () { return null; } });
  def("Animation", function () { return null; }, { "default": null, spring: null, easeInOut: null, linear: null, bouncy: null, smooth: null, snappy: null });
  return env;
}

function formatNumber(n, style) {
  try {
    if (isEnum(style)) {
      if (style.name === "currency") return new Intl.NumberFormat(undefined, { style: "currency", currency: String(argL(style.args, "code") || "USD") }).format(n);
      if (style.name === "percent") return new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(n);
    }
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
  } catch (e) { return fmt(n); }
}

function cssColor(v, line) {
  if (v === null || v === undefined) return "transparent";
  if (typeof v === "string") return v;
  if (isEnum(v) && COLORS[v.name]) return COLORS[v.name];
  if (isEnum(v) && MATERIALS[v.name] !== undefined) return "color-mix(in srgb, var(--sp-card) " + Math.round(MATERIALS[v.name] * 100) + "%, transparent)";
  if (K(v, "css")) return v.css;
  throw SprigError(cap(typeName(v)) + " isn’t a color. Try .blue, .red or \"#ff8800\"", line);
}

/* ---------------- App ---------------- */
var VIEW_TYPES = {};
"NavigationLink NavigationSplitView TabView Tab LazyVGrid LazyHGrid Grid GridRow Menu DisclosureGroup GroupBox DatePicker ColorPicker Gauge ContentUnavailableView LabeledContent ShareLink EditButton AsyncImage AnyView ControlGroup ViewThatFits ToolbarItem ToolbarItemGroup GeometryReader ScrollViewReader TimelineView VStack HStack ZStack LazyVStack LazyHStack NavigationStack NavigationView WindowGroup Group Text Label Image Button TextField SecureField TextEditor Toggle Slider Stepper Picker Spacer Divider List Form Section ScrollView Link ProgressView Rectangle Circle Capsule RoundedRectangle Ellipse Color EmptyView".split(" ").forEach(function (n) { VIEW_TYPES[n] = 1; });
var IGNORED_MODS = {};
"badge tabItem swipeActions onDelete onMove sheet fullScreenCover popover alert confirmationDialog navigationDestination contextMenu tabViewStyle navigationSplitViewStyle datePickerStyle gaugeStyle groupBoxStyle menuStyle labelStyle toggleStyle buttonBorderShape presentationCornerRadius presentationBackground scrollTargetBehavior scrollTargetLayout tag textFieldStyle listStyle pickerStyle resizable keyboardType textInputAutocapitalization autocapitalization autocorrectionDisabled disableAutocorrection navigationBarTitleDisplayMode imageScale symbolRenderingMode contentShape labelsHidden fixedSize layoutPriority toolbar help accessibilityLabel accessibilityHint listRowSeparator scrollIndicators submitLabel onChange onReceive environment environmentObject focused onDisappear refreshable preferredColorScheme statusBarHidden ignoresSafeArea edgesIgnoringSafeArea scrollContentBackground listRowInsets listRowBackground listSectionSpacing headerProspective textSelection frameMinimum interactiveDismissDisabled presentationDetents presentationDragIndicator navigationBarBackButtonHidden toolbarBackground toolbarColorScheme navigationBarHidden scrollDismissesKeyboard sensoryFeedback symbolEffect contentTransition onHover".split(" ").forEach(function (n) { IGNORED_MODS[n] = 1; });
var MAX_STEPS = 1000000;
var LAZY_MODS = { sheet: 1, fullScreenCover: 1, popover: 1, alert: 1, confirmationDialog: 1, navigationDestination: 1, contextMenu: 1 };
function textOfNodes(nodes) {
  var out = [];
  (nodes || []).forEach(function (n) {
    if ((n.type === "Text" || n.type === "Label" || n.type === "Button") && posArg(n.args, 0) !== undefined && !isViews(posArg(n.args, 0))) out.push(fmt(posArg(n.args, 0)));
    else out.push(textOfNodes(n.children));
  });
  return out.join(" ").trim();
}
function findTitle(nodes) {
  for (var i = 0; i < (nodes || []).length; i++) {
    var n = nodes[i];
    for (var j = n.mods.length - 1; j >= 0; j--) if (n.mods[j].name === "navigationTitle") return fmt(posArg(n.mods[j].args, 0));
    if (n.type === "NavStack" || n.type === "TabView") continue;
    var t = findTitle(n.children); if (t) return t;
  }
  return null;
}
function findModArg(nodes, name) {
  for (var i = 0; i < (nodes || []).length; i++) {
    var n = nodes[i];
    for (var j = 0; j < n.mods.length; j++) if (n.mods[j].name === name) return posArg(n.mods[j].args, 0);
    var r = findModArg(n.children, name); if (r !== undefined) return r;
  }
  return undefined;
}
function typeKeyName(tp) { if (K(tp, "type")) return tp.def.name; if (typeof tp === "function") return tp.__name; return null; }
function valueTypeKeys(v, app) {
  if (isInst(v)) return [v.type.name];
  if (isEnum(v)) { var td = app.typeOfValue(v); return td ? [td.name] : []; }
  if (typeof v === "string") return ["String"];
  if (typeof v === "number") return Number.isInteger(v) ? ["Int", "Double"] : ["Double", "Int"];
  if (typeof v === "boolean") return ["Bool"];
  return [];
}
function animSpec(v) {
  var spec = { dur: 350, ease: "cubic-bezier(.25,.1,.25,1)", delay: 0 };
  if (!isEnum(v)) return spec;
  var a = v.args, d = argL(a, "duration"), resp = argL(a, "response"), bounce = argL(a, "bounce"), damp = argL(a, "dampingFraction");
  switch (v.name) {
    case "linear": spec.ease = "linear"; spec.dur = (d !== undefined ? d : .35) * 1000; break;
    case "easeIn": spec.ease = "cubic-bezier(.42,0,1,1)"; spec.dur = (d !== undefined ? d : .35) * 1000; break;
    case "easeOut": spec.ease = "cubic-bezier(0,0,.58,1)"; spec.dur = (d !== undefined ? d : .35) * 1000; break;
    case "easeInOut": spec.ease = "cubic-bezier(.42,0,.58,1)"; spec.dur = (d !== undefined ? d : .35) * 1000; break;
    case "spring": case "interpolatingSpring": case "interactiveSpring":
      spec.ease = (bounce !== undefined && bounce > 0.15) || (damp !== undefined && damp < 0.7) ? "cubic-bezier(.34,1.45,.64,1)" : "cubic-bezier(.3,1.15,.5,1)";
      spec.dur = (resp !== undefined ? resp * 1.2 : d !== undefined ? d : .5) * 1000; break;
    case "bouncy": spec.ease = "cubic-bezier(.34,1.56,.64,1)"; spec.dur = (d || .55) * 1000; break;
    case "snappy": spec.ease = "cubic-bezier(.2,.95,.3,1.05)"; spec.dur = (d || .3) * 1000; break;
    case "smooth": spec.dur = (d || .5) * 1000; break;
  }
  if (v.delay) spec.delay = v.delay * 1000;
  if (v.speed) spec.dur /= v.speed;
  return spec;
}

function el(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; return e; }

function App(mount, opts) {
  this.mount = mount; this.opts = opts || {};
  this.prog = null; this.globals = null; this.stateKeys = null; this.lastSrc = null;
  this.steps = 0; this.depth = 0; this.vdepth = 0; this.renderQueued = false;
  this.appeared = new Set(); this.warnings = [];
  this.viewStates = new Map(); this.touched = new Set(); this.scopes = [{ key: "root", counts: {} }];
  this.envObjs = []; this.envCache = new WeakMap(); this.enumCases = {};
  this.navs = []; this.present = []; this.overlays = []; this.changeMem = new Map(); this.changeSeen = new Set();
  this.timers = new Map(); this.timerSeen = new Map(); this.jsTimers = new Set(); this.animPending = null; this.navAnim = null;
  this.navIds = new Map(); this.navSeq = 0; this.toolbar = []; this.titleMode = null; this.postAnims = [];
  injectCSS();
  if (this.opts.contained) mount.classList.add("sp-contained");
  this.rootEl = el("div", "sp-root");
  this.layerEl = el("div", "sp-layer");
  mount.appendChild(this.rootEl);
  mount.appendChild(this.layerEl);
}
var AP = App.prototype;

AP.startJsTimer = function (fn, secs, rep, handle) {
  if (!fn) return null;
  var self = this, id;
  var cb = function () { if (!rep) self.jsTimers.delete(id); self.runAction(fn, handle ? [handle] : []); };
  id = rep ? setInterval(cb, Math.max(16, secs * 1000)) : setTimeout(cb, Math.max(0, secs * 1000));
  this.jsTimers.add(id);
  return id;
};
AP.clearJsTimers = function () { this.jsTimers.forEach(function (id) { clearTimeout(id); clearInterval(id); }); this.jsTimers.clear(); };
AP.syncTimers = function () {
  var self = this, seen = this.timerSeen;
  this.timers.forEach(function (t, k) { if (!seen.has(k) || seen.get(k).every !== t.every) { clearInterval(t.id); self.timers.delete(k); } });
  seen.forEach(function (v, k) {
    var t = self.timers.get(k);
    if (t) { t.fn = v.fn; return; }
    var entry = { every: v.every, fn: v.fn };
    entry.id = setInterval(function () { if (entry.fn) self.runAction(entry.fn, [mkDate(Date.now())]); else self.requestRender(); }, Math.max(16, v.every * 1000));
    self.timers.set(k, entry);
  });
};
AP.update = function (src) {
  this.lastSrc = src;
  this.clearJsTimers();
  var prog;
  try { prog = new Parser(src).program(); this.setup(prog); }
  catch (e) { this.fail(e); return false; }
  return this.render();
};
AP.updateProgram = function (prog) {
  this.lastSrc = null; this.lastProg = prog;
  this.clearJsTimers();
  try { this.setup(prog); } catch (e) { this.fail(e); return false; }
  return this.render();
};
AP.reset = function (src) {
  this.globals = null; this.stateKeys = null; this.appeared.clear(); this.viewStates = new Map(); this.changeMem = new Map();
  this.timers.forEach(function (t) { clearInterval(t.id); }); this.timers = new Map();
  if (src === undefined && this.lastSrc === null && this.lastProg) return this.updateProgram(this.lastProg);
  return this.update(src !== undefined ? src : (this.lastSrc || ""));
};
AP.setup = function (prog) {
  var oldG = this.globals, oldKeys = this.stateKeys || new Map(), keys = new Map();
  var g = new Env(makeBuiltins(this));
  g.consts = new Set();
  var prevProg = this.prog, prevG = this.globals, self = this;
  this.prog = prog; this.globals = g; this.envCache = new WeakMap(); this.enumCases = {};
  try {
    Object.keys(prog.types).forEach(function (n) {
      var td = prog.types[n];
      td.staticVals = new Map();
      g.vars.set(n, { __k: "type", def: td });
      if (td.kind === "enum") td.cases.forEach(function (c) { if (!self.enumCases[c.name]) self.enumCases[c.name] = td; });
    });
    prog.funcs.forEach(function (f) { g.vars.set(f.name, { __k: "closure", params: f.params, body: f.body, env: g, name: f.name, view: f.view }); });
    this.steps = 0; this.depth = 0;
    for (var i = 0; i < prog.decls.length; i++) {
      var d = prog.decls[i];
      var key = d.kind + ":" + JSON.stringify(d.init, function (k, v) { return k === "line" ? undefined : v; });
      var v;
      if (d.kind === "state" && oldG && oldKeys.get(d.name) === key && oldG.vars.has(d.name)) v = oldG.vars.get(d.name);
      else v = clone(this.eval(d.init, g));
      g.vars.set(d.name, v);
      if (d.kind === "state") keys.set(d.name, key); else g.consts.add(d.name);
    }
  } catch (e) { this.prog = prevProg; this.globals = prevG; throw e; }
  this.stateKeys = keys;
};
AP.fail = function (e) {
  if (!e.sprig) { console.error(e); e = SprigError("Sprig hit an internal problem: " + e.message, null); }
  this.rootEl.classList.add("sp-stale");
  if (this.opts.onError) this.opts.onError(e);
  else {
    var box = this.mount.querySelector(".sp-error") || el("div", "sp-error");
    box.textContent = "Sprig: " + (e.line ? "line " + e.line + ": " : "") + e.message;
    if (!box.parentNode) this.mount.insertBefore(box, this.mount.firstChild);
  }
};
AP.ok = function () {
  this.rootEl.classList.remove("sp-stale");
  if (this.opts.onError) this.opts.onError(null);
  else { var box = this.mount.querySelector(".sp-error"); if (box) box.remove(); }
  if (this.opts.onWarn) this.opts.onWarn(this.warnings.slice());
};
AP.warn = function (msg, line) {
  var w = (line ? "Line " + line + ": " : "") + msg;
  if (this.warnings.indexOf(w) < 0) this.warnings.push(w);
};
AP.tick = function (line) { if (++this.steps > MAX_STEPS) throw SprigError("This is taking too long. Is there an infinite loop?", line); };

AP.entryItems = function () {
  var p = this.prog, synth = function (n) { return [{ k: "view", name: n, args: [], closures: [], mods: [], line: p.types[n].line }]; };
  if (p.main) return synth(p.main);
  if (p.preview) return p.preview;
  if (p.types.ContentView && p.types.ContentView.isView) return synth("ContentView");
  for (var n in p.types) if (p.types[n].isView) return synth(n);
  return [];
};

AP.render = function () {
  if (!this.prog || !this.globals) return false;
  this.steps = 0; this.depth = 0; this.vdepth = 0; this.navTitle = null; this.pendingAppear = []; this.warnings = [];
  this.scopes = [{ key: "root", counts: {} }]; this.touched = new Set(); this.envObjs = [];
  this.navs = []; this.present = []; this.overlays = []; this.changeSeen = new Set(); this.timerSeen = new Map();
  this.toolbar = []; this.titleMode = null; this.postAnims = [];
  var anim = null, fresh, layer, self = this;
  try {
    var items = this.prog.body.length ? this.prog.body : this.entryItems();
    var nodes = this.buildViews(items, this.globals);
    anim = this.animPending; this.animPending = null;
    fresh = el("div", "sp-root");
    if (isFlush(nodes)) fresh.classList.add("sp-flush");
    var out = [];
    for (var i = 0; i < nodes.length; i++) out.push(this.renderNode(nodes[i], "v"));
    if (this.toolbar.length) fresh.appendChild(this.renderToolbarRow(this.toolbar));
    if (this.navTitle !== null) { var h = el("div", "sp-navtitle"); h.textContent = this.navTitle; fresh.appendChild(h); }
    out.forEach(function (x) { fresh.appendChild(x); });
    layer = el("div", "sp-layer");
    this.overlays.forEach(function (o) { layer.appendChild(self.renderOverlay(o)); });
  } catch (e) { this.animPending = null; this.fail(e); return false; }
  var vs = this.viewStates, touched = this.touched, cm = this.changeMem, cs = this.changeSeen;
  Array.from(vs.keys()).forEach(function (k) { if (!touched.has(k)) vs.delete(k); });
  Array.from(cm.keys()).forEach(function (k) { if (!cs.has(k)) cm.delete(k); });
  var roots = [this.rootEl, this.layerEl], prevGeo = anim ? collectMGE(roots) : null;
  if (anim) [fresh, layer].forEach(function (x) { x.classList.add("sp-animating"); x.style.setProperty("--sp-dur", anim.dur + "ms"); x.style.setProperty("--sp-ease", anim.ease); x.style.setProperty("--sp-delay", anim.delay + "ms"); });
  var ctx = { anim: anim, inserted: [] };
  morph(this.rootEl, fresh, ctx);
  morph(this.layerEl, layer, ctx);
  if (anim) {
    runEnter(ctx.inserted, anim, prevGeo);
    playMGE(prevGeo, roots, anim);
    clearTimeout(this.animTimer);
    this.animTimer = setTimeout(function () { roots.forEach(function (x) { x.classList.remove("sp-animating"); ["--sp-dur", "--sp-ease", "--sp-delay"].forEach(function (v) { x.style.removeProperty(v); }); }); }, anim.dur + anim.delay + 80);
  }
  this.postAnims.forEach(function (a) {
    var t = null;
    roots.forEach(function (r) { if (!t) t = r.querySelector('[data-navscreen="' + a.id + '"]'); });
    if (t && t.animate) t.animate(a.dir > 0 ? [{ transform: "translateX(40%)", opacity: 0 }, { transform: "none", opacity: 1 }] : [{ transform: "translateX(-25%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 320, easing: "cubic-bezier(.2,.9,.3,1)" });
  });
  this.ok();
  this.syncTimers();
  var pend = this.pendingAppear;
  pend.forEach(function (x) { if (x && x.fn) self.runAction(x.fn, x.args); else self.runAction(x); });
  return true;
};
function isFlush(nodes) { return nodes.length === 1 && (nodes[0].type === "NavStack" || nodes[0].type === "TabView") && !nodes[0].mods.some(function (m) { return m.name === "padding"; }); }
AP.requestRender = function () {
  if (this.renderQueued) return;
  this.renderQueued = true;
  var self = this;
  Promise.resolve().then(function () { self.renderQueued = false; self.render(); });
};
AP.runAction = function (fn, args) {
  this.steps = 0; this.depth = 0;
  try { this.callFn(fn, (args || []).map(function (v) { return v && v.label !== undefined && v.value !== undefined ? v : { label: null, value: v }; }), null); }
  catch (e) { this.fail(e); return; }
  this.requestRender();
};

function bindParams(app, env, params, args, line, who) {
  var used = {}, vals = [], has = [];
  params.forEach(function (p, k) {
    if (!p.label) return;
    for (var i = 0; i < args.length; i++) if (!used[i] && args[i].label === p.label) { used[i] = 1; vals[k] = args[i].value; has[k] = true; return; }
  });
  var ai = 0;
  params.forEach(function (p, k) {
    if (has[k]) return;
    while (ai < args.length && (used[ai] || (args[ai].label && params.some(function (q) { return q.label === args[ai].label; })))) ai++;
    if (ai < args.length) { used[ai] = 1; vals[k] = args[ai].value; has[k] = true; ai++; }
  });
  params.forEach(function (p, k) {
    var v;
    if (has[k]) v = vals[k];
    else if (p.def) v = app.eval(p.def, env);
    else throw SprigError((who ? "“" + who + "”" : "This function") + " needs a value for “" + (p.label || p.name) + "”", line);
    if (p.name.charAt(0) === "$") { env.vars.set(p.name.slice(1), v); env.vars.set(p.name, v); }
    else env.vars.set(p.name, isBinding(v) || K(v, "object") ? v : clone(v));
  });
  args.forEach(function (a, i) { env.vars.set("$" + i, a.value); });
}

AP.runBody = function (body, env) {
  if (body.length === 1) {
    var s = body[0];
    if (s.k === "expr") return this.eval(s.e, env);
    if (s.k === "switch" || s.k === "if") {
      var r = s.k === "switch" ? this.execSwitch(s, env, true) : this.execIf(s, env, true);
      return r && (r.kind === "return" || r.kind === "value") ? r.v : undefined;
    }
  }
  var sig = this.execBlock(body, env);
  return sig && sig.kind === "return" ? sig.v : undefined;
};

AP.callFn = function (fn, args, line) {
  if (typeof fn === "function") return fn(args, line);
  if (K(fn, "type")) return this.construct(fn.def, args, line);
  if (isViews(fn)) return fn;
  if (K(fn, "keypath")) return this.walkKeyPath(posArg(args, 0), fn.path, line);
  if (!isClosure(fn)) throw SprigError(cap(typeName(fn)) + " can’t be called like a function", line);
  if (++this.depth > 200) throw SprigError("Too much recursion: a function keeps calling itself", line);
  try {
    var env = new Env(fn.env);
    bindParams(this, env, fn.params, args, line, fn.name);
    if (fn.view) return { __k: "views", nodes: this.buildViews(fn.body, env) };
    return this.runBody(fn.body, env);
  } finally { this.depth--; }
};
AP.walkKeyPath = function (v, path, line) {
  for (var i = 0; i < path.length; i++) if (path[i] !== "self") v = this.getMember(v, path[i], line);
  return v;
};

AP.evalArgs = function (args, env) { var self = this; return args.map(function (a) { return { label: a.label, value: self.eval(a.value, env) }; }); };

AP.eval = function (n, env) {
  this.tick(n.line);
  switch (n.k) {
    case "lit": return n.v;
    case "str": { var self = this; return n.parts.map(function (p) { return typeof p === "string" ? p : fmt(self.eval(p, env)); }).join(""); }
    case "interp": {
      var iv = this.eval(n.e, env);
      if (n.spec) return sprintf(this.eval(n.spec, env), [iv]);
      if (n.style) { var st = this.eval(n.style, env); return K(iv, "date") ? formatDate(iv.t, st && st.args) : formatNumber(iv, st); }
      return fmt(iv);
    }
    case "id": {
      var e = env.find(n.name);
      if (!e) {
        if ((this.prog && this.prog.views[n.name]) || VIEW_TYPES[n.name]) throw SprigError("“" + n.name + "” is a view. Use it inside a layout, not as a value", n.line);
        throw SprigError("Can’t find anything called “" + n.name + "”", n.line);
      }
      var v = e.vars.get(n.name);
      return isBinding(v) ? v.get() : v;
    }
    case "bind": return this.evalBind(n, env);
    case "keypath": return { __k: "keypath", path: n.path };
    case "enum": return mkEnum(n.name, n.args.length ? this.evalArgs(n.args, env) : null);
    case "arr": { var s2 = this; return n.items.map(function (x) { return clone(s2.eval(x, env)); }); }
    case "dict": { var o = {}; for (var i = 0; i < n.entries.length; i++) o[fmt(this.eval(n.entries[i][0], env))] = clone(this.eval(n.entries[i][1], env)); return o; }
    case "un": {
      var uv = this.eval(n.e, env);
      if (n.op === "!") return !truthy(uv);
      if (typeof uv !== "number") throw SprigError("Can’t negate " + typeName(uv), n.line);
      return -uv;
    }
    case "bin":
      if (n.op === "&&") return truthy(this.eval(n.l, env)) && truthy(this.eval(n.r, env));
      if (n.op === "||") return truthy(this.eval(n.l, env)) || truthy(this.eval(n.r, env));
      if (n.op === "??") { var lv = this.eval(n.l, env); return lv === null || lv === undefined ? this.eval(n.r, env) : lv; }
      return arith(n.op, this.eval(n.l, env), this.eval(n.r, env), n.line);
    case "tern": return truthy(this.eval(n.c, env)) ? this.eval(n.a, env) : this.eval(n.b, env);
    case "force": { var fv = this.eval(n.e, env); if (fv === null || fv === undefined) throw SprigError("Unexpectedly found nil while unwrapping with !", n.line); return fv; }
    case "mem": {
      var mo = this.eval(n.o, env);
      if (n.opt && (mo === null || mo === undefined)) return null;
      return this.getMember(mo, n.name, n.line);
    }
    case "idx": {
      var obj = this.eval(n.o, env), ix = this.eval(n.i, env);
      if (isRange(obj)) obj = toArray(obj, n.line);
      if (isRange(ix) && (Array.isArray(obj) || typeof obj === "string")) { var arr = Array.from(obj).slice(ix.lo, ix.incl ? ix.hi + 1 : ix.hi); return typeof obj === "string" ? arr.join("") : arr; }
      if (Array.isArray(obj) || typeof obj === "string") {
        if (typeof ix !== "number" || !Number.isInteger(ix)) throw SprigError("An index must be a whole number", n.line);
        if (ix < 0 || ix >= obj.length) throw SprigError("Index " + ix + " is out of range (count is " + obj.length + ")", n.line);
        return typeof obj === "string" ? Array.from(obj)[ix] : obj[ix];
      }
      if (isDict(obj)) { var key = fmt(ix); return hasOwn(obj, key) ? obj[key] : null; }
      throw SprigError("Can’t use [ ] on " + typeName(obj), n.line);
    }
    case "call": {
      var f = n.f;
      if (f.k === "mem") {
        var co = this.eval(f.o, env);
        if (f.opt && (co === null || co === undefined)) return null;
        return this.callMethod(co, f.name, this.evalArgs(n.args, env), f.o, env, n.line);
      }
      if (f.k === "id" && this.prog) {
        var fe = env.find(f.name), utd = this.prog.types[f.name];
        if ((!fe && (VIEW_TYPES[f.name] || this.prog.views[f.name])) || (utd && utd.isView && fe === this.globals)) {
          var vout = [];
          this.buildView({ k: "view", name: f.name, args: n.args, closures: [], mods: [], line: n.line }, env, vout);
          return { __k: "views", nodes: vout };
        }
      }
      if (f.k === "enum") return mkEnum(f.name, this.evalArgs(n.args, env));
      return this.callFn(this.eval(f, env), this.evalArgs(n.args, env), n.line);
    }
    case "closure": return { __k: "closure", params: n.params.map(function (p) { return { name: p, label: null, def: null }; }), body: n.body, env: env };
  }
  throw SprigError("Unsupported expression", n.line);
};

AP.evalBind = function (n, env) {
  var be = env.find(n.name), app = this, nm = n.name;
  if (!be) throw SprigError("Can’t find “" + n.name + "” to bind to", n.line);
  var cur = be.vars.get(nm);
  if (!n.path.length) {
    if (isBinding(cur)) return cur;
    return { __k: "binding", get: function () { return be.vars.get(nm); }, set: function (x) { be.vars.set(nm, x); app.requestRender(); } };
  }
  var path = n.path.map(function (p) { return p.idx ? { idx: app.eval(p.idx, env) } : p; });
  var base = function () { var v = be.vars.get(nm); return isBinding(v) ? v.get() : v; };
  var step = function (v, p) {
    if (p.mem) return app.getMember(v, p.mem, n.line);
    if (Array.isArray(v)) { if (p.idx < 0 || p.idx >= v.length) throw SprigError("Index " + fmt(p.idx) + " is out of range", n.line); return v[p.idx]; }
    if (isDict(v)) return v[fmt(p.idx)];
    throw SprigError("Can’t bind into " + typeName(v), n.line);
  };
  var walk = function (upto) { var v = base(); for (var i = 0; i < upto; i++) v = step(v, path[i]); return v; };
  return {
    __k: "binding",
    get: function () { return walk(path.length); },
    set: function (x) {
      var c = walk(path.length - 1), last = path[path.length - 1];
      if (last.mem) app.setField(c, last.mem, x, n.line);
      else if (Array.isArray(c)) c[last.idx] = x;
      else if (isDict(c)) c[fmt(last.idx)] = x;
      app.requestRender();
    }
  };
};

function arith(op, a, b, line) {
  if (K(a, "date") && K(b, "date")) { a = a.t; b = b.t; if (op === "-") return (a - b) / 1000; }
  if (op === "+" && isViews(a) && isViews(b)) {
    var ka = a.nodes.length === 1 && a.nodes[0].type === "TextJoin" && !a.nodes[0].mods.length ? a.nodes[0].children : a.nodes;
    return { __k: "views", nodes: [{ type: "TextJoin", args: [], children: ka.concat(b.nodes), slots: {}, mods: [], line: line }] };
  }
  if (isEnum(a) && a.name === "now" && (op === "+" || op === "-")) {
    var secs = typeof b === "number" ? b : isEnum(b) ? (b.name === "milliseconds" ? posArg(b.args, 0) / 1000 : b.name === "nanoseconds" ? posArg(b.args, 0) / 1e9 : posArg(b.args, 0)) : 0;
    return { __k: "deadline", s: op === "+" ? secs : -secs };
  }
  switch (op) {
    case "==": return eq(a, b);
    case "!=": return !eq(a, b);
    case "+":
      if (typeof a === "string" || typeof b === "string") {
        if (typeof a !== "string" || typeof b !== "string") throw SprigError("Can’t add " + typeName(a) + " and " + typeName(b) + ". Use \"\\(value)\" to put a value in a string", line);
        return a + b;
      }
      if (Array.isArray(a) && Array.isArray(b)) return a.concat(b);
      if (K(a, "date") && typeof b === "number") return mkDate(a.t + b * 1000);
      break;
    case "..<": case "...":
      if (typeof a !== "number" || typeof b !== "number") throw SprigError("Ranges need numbers on both sides", line);
      if (b < a) throw SprigError("A range can’t end before it starts (" + fmt(a) + op + fmt(b) + ")", line);
      return { __k: "range", lo: a, hi: b, incl: op === "..." };
    case "<": case ">": case "<=": case ">=":
      if (typeof a === "string" && typeof b === "string") { var c = cmp(a, b); return op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0; }
  }
  if (typeof a !== "number" || typeof b !== "number") throw SprigError("Can’t use “" + op + "” with " + typeName(a) + " and " + typeName(b), line);
  switch (op) {
    case "+": return a + b;
    case "-": return a - b;
    case "*": return a * b;
    case "/": if (b === 0) throw SprigError("Division by zero", line); return a / b;
    case "%": if (b === 0) throw SprigError("Division by zero", line); return a % b;
    case "<": return a < b;
    case ">": return a > b;
    case "<=": return a <= b;
    case ">=": return a >= b;
  }
  throw SprigError("Unknown operator “" + op + "”", line);
}

/* ---------------- Types: structs, classes, enums ---------------- */
AP.typeOfValue = function (v) {
  if (isInst(v)) return v.type;
  if (isEnum(v)) return v.etype || this.enumCases[v.name] || null;
  return null;
};
AP.selfEnv = function (self) {
  if (self !== null && typeof self === "object") { var c = this.envCache.get(self); if (c) return c; }
  var e = new Env(this.globals); e.vars = new FieldMap(self, this);
  if (self !== null && typeof self === "object") this.envCache.set(self, e);
  return e;
};
AP.memberOf = function (self, name) {
  var td = this.typeOfValue(self);
  if (!td) return undefined;
  var c = td.computed[name];
  if (c) {
    var env = new Env(this.selfEnv(self));
    if (c.view) return { __k: "views", nodes: this.buildViews(c.body, env) };
    return this.runBody(c.body, env);
  }
  var m = td.methods[name];
  if (m) return { __k: "closure", params: m.params, body: m.body, env: this.selfEnv(self), name: name, view: m.view };
  return undefined;
};
AP.rawOf = function (v, line) {
  var td = this.typeOfValue(v);
  if (!td) throw SprigError("." + v.name + " has no rawValue", line);
  for (var i = 0; i < td.cases.length; i++) {
    var c = td.cases[i];
    if (c.name !== v.name) continue;
    if (c.raw) return this.eval(c.raw, this.globals);
    if (td.rawType === "String" || td.rawType === "Character") return c.name;
    if (td.rawType === "Int") { var n = 0; for (var j = 0; j <= i; j++) { if (td.cases[j].raw) n = this.eval(td.cases[j].raw, this.globals); else if (j > 0) n++; } return n; }
    throw SprigError(td.name + " has no raw values. Declare it as enum " + td.name + ": String", line);
  }
  throw SprigError(td.name + " has no case “" + v.name + "”", line);
};
AP.typeMember = function (td, name, line) {
  if (name === "self") return { __k: "type", def: td };
  if (td.kind === "enum") {
    if (name === "allCases") return td.cases.map(function (c) { return mkEnum(c.name, null, td); });
    for (var i = 0; i < td.cases.length; i++) if (td.cases[i].name === name) {
      if (td.cases[i].assoc) { var f = function (args) { return mkEnum(name, args, td); }; return f; }
      return mkEnum(name, null, td);
    }
  }
  var st = td.statics, self = { __k: "type", def: td };
  for (var j = 0; j < st.props.length; j++) if (st.props[j].name === name) {
    if (!td.staticVals.has(name)) td.staticVals.set(name, clone(st.props[j].def ? this.eval(st.props[j].def, this.globals) : null));
    return td.staticVals.get(name);
  }
  if (st.computed[name]) return this.runBody(st.computed[name].body, new Env(this.globals));
  if (st.methods[name]) { var e = new Env(this.globals); e.vars.set("self", self); var m = st.methods[name]; return { __k: "closure", params: m.params, body: m.body, env: e, name: name, view: m.view }; }
  if (name === "init") return self;
  throw SprigError(td.name + " has no member “" + name + "”", line);
};
function pickInit(inits, args) {
  for (var i = 0; i < inits.length; i++) {
    var ps = inits[i].params, ok = true;
    args.forEach(function (a) { if (a.label && !ps.some(function (p) { return p.label === a.label; })) ok = false; });
    var required = ps.filter(function (p) { return !p.def; }).length;
    if (ok && args.length >= required && args.length <= ps.length) return inits[i];
  }
  return inits[0];
}
AP.construct = function (td, args, line) {
  if (td.kind === "enum") {
    var rv = argL(args, "rawValue");
    if (rv !== undefined) { for (var i = 0; i < td.cases.length; i++) { var cv = mkEnum(td.cases[i].name, null, td); if (eq(this.rawOf(cv, line), rv)) return cv; } return null; }
    throw SprigError("Make a " + td.name + " from one of its cases, like ." + (td.cases[0] ? td.cases[0].name : "name"), line);
  }
  if (td.isView) throw SprigError("“" + td.name + "” is a view. Use it inside a layout, not as a value", line);
  var inst = { __k: td.kind === "class" ? "object" : "struct", type: td, f: {} };
  this.initInstance(inst, td, args, line, false);
  return inst;
};
function toBinding(v) {
  if (isBinding(v)) return v;
  if (isEnum(v) && v.name === "constant") { var cv = posArg(v.args, 0); return { __k: "binding", get: function () { return cv; }, set: function () {} }; }
  return null;
}
AP.initInstance = function (inst, td, args, line, viewCtx) {
  var g = this.globals, self = this;
  var skip = function (p) { return (viewCtx && (STATE_W[p.wrapper] || p.wrapper === "Environment" || p.wrapper === "EnvironmentObject")) || p.wrapper === "Namespace"; };
  if (td.inits.length) {
    td.props.forEach(function (p) {
      if (skip(p)) return;
      if (p.def) inst.f[p.name] = clone(self.eval(p.def, g));
      else if (p.optional) inst.f[p.name] = null;
    });
    var init = pickInit(td.inits, args);
    var env = new Env(this.selfEnv(inst));
    bindParams(this, env, init.params, args, line, td.name);
    var sig = this.execBlock(init.body, env);
    td.props.forEach(function (p) {
      if (!skip(p) && !hasOwn(inst.f, p.name)) throw SprigError(td.name + "’s init doesn’t set “" + p.name + "”", line);
    });
    return;
  }
  var used = {}, unl = [], pos = 0;
  args.forEach(function (a, i) { if (!a.label) unl.push(i); });
  td.props.forEach(function (p) {
    if (skip(p)) return;
    var ai = -1;
    for (var i = 0; i < args.length; i++) if (!used[i] && (args[i].label === p.name || args[i].label === "_" + p.name)) { ai = i; break; }
    var v;
    if (ai >= 0) { used[ai] = 1; v = args[ai].value; }
    else if (p.def) v = self.eval(p.def, g);
    else if (pos < unl.length) { used[unl[pos]] = 1; v = args[unl[pos++]].value; }
    else if (p.optional) v = null;
    else if (p.name === "content" && viewCtx) v = { __k: "views", nodes: [] };
    else throw SprigError("“" + td.name + "(…)” needs a value for “" + p.name + "”", line);
    if (p.wrapper === "Binding") {
      var b = toBinding(v);
      if (!b) throw SprigError("“" + p.name + "” in " + td.name + " is a @Binding, so pass it with $, like " + p.name + ": $" + p.name, line);
      v = b;
    }
    inst.f[p.name] = isBinding(v) || K(v, "object") ? v : clone(v);
  });
  args.forEach(function (a, i) {
    if (a.label && !used[i] && a.label !== "content" && !(viewCtx && td.props.some(function (p) { return p.name === a.label; })))
      throw SprigError(td.name + " has no property “" + a.label + "”", line);
  });
};
AP.setField = function (o, name, v, line) {
  if (isInst(o)) {
    if (o.store && hasOwn(o.store, name)) { o.store[name] = v; this.persist(o, name); this.requestRender(); return; }
    var cur = o.f[name];
    if (isBinding(cur)) { cur.set(v); return; }
    if (!hasOwn(o.f, name) && !o.type.props.some(function (p) { return p.name === name; })) throw SprigError(o.type.name + " has no property “" + name + "”", line);
    o.f[name] = v;
    if (K(o, "object")) this.requestRender();
    return;
  }
  if (K(o, "type")) { o.def.staticVals.set(name, v); this.requestRender(); return; }
  if (isDict(o)) { o[name] = v; return; }
  throw SprigError("Can’t change “." + name + "” on " + typeName(o), line);
};
AP.persist = function (o, name) {
  if (!o.persist || !o.persist[name]) return;
  try { localStorage.setItem(o.persist[name], JSON.stringify(o.store[name])); } catch (e) {}
};

AP.getMember = function (o, name, line) {
  if (isInst(o)) {
    if (o.store && hasOwn(o.store, name)) return o.store[name];
    if (hasOwn(o.f, name)) { var fv = o.f[name]; return isBinding(fv) ? fv.get() : fv; }
    var m = this.memberOf(o, name);
    if (m !== undefined) return m;
    if (o.type.props.some(function (p) { return p.name === name; })) return null;
    throw SprigError(o.type.name + " has no property “" + name + "”", line);
  }
  if (K(o, "type")) return this.typeMember(o.def, name, line);
  if (isEnum(o)) {
    if (name === "rawValue") return this.rawOf(o, line);
    if (name === "id" && this.typeOfValue(o) && !this.typeOfValue(o).computed.id) return o.name;
    var em = this.memberOf(o, name);
    if (em !== undefined) return em;
  }
  if (K(o, "date")) {
    if (name === "timeIntervalSince1970") return o.t / 1000;
    if (name === "timeIntervalSinceNow") return (o.t - Date.now()) / 1000;
  }
  if (isRange(o)) {
    if (name === "lowerBound") return o.lo;
    if (name === "upperBound") return o.hi;
    o = toArray(o, line);
  }
  if (Array.isArray(o)) {
    switch (name) {
      case "count": return o.length;
      case "isEmpty": return o.length === 0;
      case "first": return o.length ? o[0] : null;
      case "last": return o.length ? o[o.length - 1] : null;
      case "indices": return { __k: "range", lo: 0, hi: o.length, incl: false };
      case "startIndex": return 0;
      case "endIndex": return o.length;
    }
  } else if (typeof o === "string") {
    var chars = Array.from(o);
    switch (name) {
      case "count": return chars.length;
      case "isEmpty": return o.length === 0;
      case "first": return chars.length ? chars[0] : null;
      case "last": return chars.length ? chars[chars.length - 1] : null;
      case "uuidString": case "description": return o;
      case "capitalized": return o.replace(/(^|\s)(\S)/g, function (m, a, b) { return a + b.toUpperCase(); });
      case "localizedCapitalized": return o.replace(/(^|\s)(\S)/g, function (m, a, b) { return a + b.toUpperCase(); });
      case "isNumber": return /^\d$/.test(o);
      case "isLetter": return /^\p{L}$/u.test(o);
    }
  } else if (typeof o === "number") {
    if (name === "description") return fmt(o);
    if (name === "isZero") return o === 0;
  } else if (typeof o === "boolean") {
    if (name === "description") return String(o);
  } else if (typeof o === "function" && name === "self") {
    return o;
  } else if (typeof o === "function" && o.props && hasOwn(o.props, name)) {
    return o.props[name];
  } else if (isDict(o)) {
    if (hasOwn(o, name)) return o[name];
    if (name === "count") return Object.keys(o).length;
    if (name === "isEmpty") return Object.keys(o).length === 0;
    if (name === "keys") return Object.keys(o);
    if (name === "values") return Object.keys(o).map(function (k) { return o[k]; });
    throw SprigError("This dictionary has no “" + name + "” key", line);
  }
  if (o === null || o === undefined) throw SprigError("Tried to read “." + name + "” of nil. Use ?. or if let to handle a missing value", line);
  throw SprigError(cap(typeName(o)) + " has no property “" + name + "”", line);
};

AP.callMethod = function (o, name, args, objNode, env, line) {
  var self = this;
  var A = function (i) { return posArg(args, i); };
  var L = function (l) { return argL(args, l); };
  var fnArg = function () { for (var i = 0; i < args.length; i++) if (isClosure(args[i].value) || typeof args[i].value === "function" || K(args[i].value, "keypath")) return args[i].value; return null; };
  var needFn = function () { var f = fnArg(); if (!f) throw SprigError("." + name + "() needs a block, like ." + name + " { $0 … }", line); return f; };
  var call = function (fn) { var vals = Array.prototype.slice.call(arguments, 1); return self.callFn(fn, vals.map(function (v) { return { label: null, value: v }; }), line); };
  var setBack = function (v) { self.assignTo(objNode, v, env, line); };

  if (isViews(o)) {
    var vm = { name: name, args: args, closure: null, slots: null, line: line };
    if (ACTION_MODS[name]) args.forEach(function (x) { if (isClosure(x.value)) vm.closure = x.value; });
    var vnodes = o.nodes.length === 1 ? [Object.assign({}, o.nodes[0], { mods: o.nodes[0].mods.concat([vm]) })] : [{ type: "VStack", args: [], children: o.nodes, slots: {}, mods: [vm], line: line }];
    return { __k: "views", nodes: vnodes };
  }
  if (K(o, "gesture")) {
    var gc = Object.assign({}, o), gf = fnArg();
    if (name === "onChanged") gc.changed = gf;
    else if (name === "onEnded") gc.ended = gf;
    else if (name === "updating") { gc.upd = toBinding(A(0)); gc.updFn = argL(args, "body") || gf; }
    return gc;
  }
  if (K(o, "timer") && (name === "autoconnect" || name === "connect")) return o;
  if (K(o, "jstimer") && name === "invalidate") { clearTimeout(o.id); clearInterval(o.id); this.jsTimers.delete(o.id); return; }
  if (K(o, "queue")) {
    var qf = fnArg() || argL(args, "execute");
    if (name === "async") { this.startJsTimer(qf, 0, false, null); return; }
    if (name === "asyncAfter") { var dl = argL(args, "deadline"), secs = K(dl, "deadline") ? dl.s : 0; this.startJsTimer(qf, secs, false, null); return; }
    if (name === "sync") return this.callFn(qf, [], line);
  }
  if (isEnum(o) && !this.typeOfValue(o)) {
    if (name === "delay" || name === "speed") { var ce = mkEnum(o.name, o.args); ce.delay = o.delay; ce.speed = o.speed; ce[name] = A(0); return ce; }
    if (name === "repeatForever" || name === "repeatCount") return o;
    if (name === "combined") return mkEnum("combined", [{ label: null, value: o }, { label: null, value: argL(args, "with") || A(0) }]);
  }
  if (isInst(o) || isEnum(o)) {
    var td = this.typeOfValue(o);
    if (td && td.methods[name]) return this.callFn(this.memberOf(o, name), args, line);
    if (isInst(o)) {
      var fv = o.store && hasOwn(o.store, name) ? o.store[name] : o.f[name];
      if (isClosure(fv) || typeof fv === "function") return this.callFn(fv, args, line);
    }
  }
  if (K(o, "type")) return this.callFn(this.typeMember(o.def, name, line), args, line);
  if (typeof o === "boolean" && name === "toggle") { setBack(!o); return; }
  if (typeof o === "function" && o.props && typeof o.props[name] === "function") return o.props[name](args, line);
  if (isDict(o) && (isClosure(o[name]) || typeof o[name] === "function")) return this.callFn(o[name], args, line);
  if (name === "opacity" && (isEnum(o) || typeof o === "string" || K(o, "css"))) {
    var a = Math.max(0, Math.min(1, Number(A(0))));
    return { __k: "css", css: "color-mix(in srgb, " + cssColor(o, line) + " " + Math.round(a * 1000) / 10 + "%, transparent)" };
  }
  if (isEnum(o) && (name === "bold" || name === "weight" || name === "italic" || name === "monospaced")) {
    var c = mkEnum(o.name, o.args); c.weight = o.weight; c.italic = o.italic; c.mono = o.mono;
    if (name === "bold") c.weight = 700; if (name === "weight") c.weight = WEIGHTS[(A(0) || {}).name]; if (name === "italic") c.italic = true; if (name === "monospaced") c.mono = true;
    return c;
  }
  if (K(o, "date")) {
    switch (name) {
      case "formatted": return formatDate(o.t, args);
      case "addingTimeInterval": return mkDate(o.t + A(0) * 1000);
      case "timeIntervalSince": return (o.t - A(0).t) / 1000;
      case "distance": return (L("to").t - o.t) / 1000;
    }
  }
  if (isRange(o)) {
    if (name === "contains") { var x = A(0); return x >= o.lo && (o.incl ? x <= o.hi : x < o.hi); }
    o = toArray(o, line);
  }
  if (Array.isArray(o)) {
    switch (name) {
      case "append": { var cs = L("contentsOf"); if (cs !== undefined) Array.prototype.push.apply(o, toArray(cs, line).map(clone)); else o.push(clone(A(0))); return; }
      case "insert": { var at = L("at"); if (at === undefined) at = o.length; if (at < 0 || at > o.length) throw SprigError("Index " + at + " is out of range", line); o.splice(at, 0, clone(A(0))); return; }
      case "remove": {
        var offs = L("atOffsets");
        if (offs !== undefined) { toArray(offs, line).sort(function (p, q) { return q - p; }).forEach(function (ix) { o.splice(ix, 1); }); return; }
        var ri = L("at"); if (ri === undefined) ri = A(0);
        if (typeof ri !== "number" || ri < 0 || ri >= o.length) throw SprigError("Index " + fmt(ri) + " is out of range (count is " + o.length + ")", line);
        return o.splice(ri, 1)[0];
      }
      case "move": {
        var from = toArray(L("fromOffsets"), line).sort(function (p, q) { return p - q; }), to = L("toOffset");
        var moving = from.map(function (ix) { return o[ix]; });
        from.slice().reverse().forEach(function (ix) { o.splice(ix, 1); if (ix < to) to--; });
        Array.prototype.splice.apply(o, [to, 0].concat(moving)); return;
      }
      case "removeAll": { var rf = fnArg(); if (rf) { for (var i = o.length - 1; i >= 0; i--) if (truthy(call(rf, o[i]))) o.splice(i, 1); } else o.length = 0; return; }
      case "removeLast": if (!o.length) throw SprigError("Can’t removeLast() from an empty array", line); return o.pop();
      case "removeFirst": if (!o.length) throw SprigError("Can’t removeFirst() from an empty array", line); return o.shift();
      case "popLast": return o.length ? o.pop() : null;
      case "contains": { var cf = fnArg(); var t = A(0); return cf ? o.some(function (x) { return truthy(call(cf, x)); }) : o.some(function (x) { return eq(x, t); }); }
      case "firstIndex": case "lastIndex": {
        var ff = fnArg(), of = L("of");
        var test = function (x) { return ff ? truthy(call(ff, x)) : eq(x, of); };
        if (name === "firstIndex") { for (var j = 0; j < o.length; j++) if (test(o[j])) return j; }
        else { for (var j2 = o.length - 1; j2 >= 0; j2--) if (test(o[j2])) return j2; }
        return null;
      }
      case "first": { var f1 = needFn(); for (var q = 0; q < o.length; q++) if (truthy(call(f1, o[q]))) return o[q]; return null; }
      case "last": { var fl1 = needFn(); for (var q2 = o.length - 1; q2 >= 0; q2--) if (truthy(call(fl1, o[q2]))) return o[q2]; return null; }
      case "filter": { var fl = needFn(); return o.filter(function (x) { return truthy(call(fl, x)); }); }
      case "map": case "compactMap": case "flatMap": {
        var mp = needFn(); var res = o.map(function (x) { return call(mp, x); });
        if (name === "compactMap") return res.filter(function (x) { return x !== null && x !== undefined; });
        if (name === "flatMap") return [].concat.apply([], res.map(function (x) { return Array.isArray(x) ? x : [x]; }));
        return res;
      }
      case "forEach": { var fe = needFn(); o.forEach(function (x) { call(fe, x); }); return; }
      case "reduce": { var rd = needFn(); return o.reduce(function (acc, x) { return call(rd, acc, x); }, A(0)); }
      case "allSatisfy": { var al = needFn(); return o.every(function (x) { return truthy(call(al, x)); }); }
      case "count": { var cw = needFn(); return o.filter(function (x) { return truthy(call(cw, x)); }).length; }
      case "sorted": case "sort": {
        var sf = fnArg();
        var sorter = sf ? (K(sf, "keypath") ? function (p, q) { return cmp(call(sf, p), call(sf, q)); } : function (p, q) { return truthy(call(sf, p, q)) ? -1 : truthy(call(sf, q, p)) ? 1 : 0; }) : cmp;
        if (name === "sort") { o.sort(sorter); return; }
        return o.slice().sort(sorter);
      }
      case "reversed": return o.slice().reverse();
      case "reverse": o.reverse(); return;
      case "shuffled": case "shuffle": {
        var arr = name === "shuffle" ? o : o.slice();
        for (var s = arr.length - 1; s > 0; s--) { var r = Math.floor(Math.random() * (s + 1)), tmp = arr[s]; arr[s] = arr[r]; arr[r] = tmp; }
        return name === "shuffle" ? undefined : arr;
      }
      case "randomElement": return o.length ? o[Math.floor(Math.random() * o.length)] : null;
      case "joined": { var sep = L("separator"); return o.map(function (x) { return fmt(x); }).join(sep === undefined ? "" : sep); }
      case "enumerated": return o.map(function (x, i) { return { offset: i, element: x }; });
      case "min": case "max": {
        if (!o.length) return null;
        var mf = fnArg(), srt = o.slice().sort(mf ? function (p, q) { return truthy(call(mf, p, q)) ? -1 : truthy(call(mf, q, p)) ? 1 : 0; } : cmp);
        return name === "min" ? srt[0] : srt[srt.length - 1];
      }
      case "prefix": return o.slice(0, A(0));
      case "suffix": return o.slice(Math.max(0, o.length - A(0)));
      case "dropFirst": return o.slice(A(0) === undefined ? 1 : A(0));
      case "dropLast": return o.slice(0, Math.max(0, o.length - (A(0) === undefined ? 1 : A(0))));
      case "swapAt": { var i1 = A(0), i2 = A(1), sw = o[i1]; o[i1] = o[i2]; o[i2] = sw; return; }
      case "index": { var io = L("of"); for (var k = 0; k < o.length; k++) if (eq(o[k], io)) return k; return null; }
    }
  }
  if (typeof o === "string") {
    switch (name) {
      case "uppercased": return o.toUpperCase();
      case "lowercased": return o.toLowerCase();
      case "capitalized": return o.replace(/(^|\s)(\S)/g, function (m, a, b) { return a + b.toUpperCase(); });
      case "contains": return o.indexOf(fmt(A(0))) >= 0;
      case "localizedCaseInsensitiveContains": case "localizedStandardContains": return o.toLowerCase().indexOf(fmt(A(0)).toLowerCase()) >= 0;
      case "hasPrefix": return o.startsWith(fmt(A(0)));
      case "hasSuffix": return o.endsWith(fmt(A(0)));
      case "trimmed": case "trimmingCharacters": return o.trim();
      case "split": { var sp = L("separator"); if (sp === undefined) sp = A(0); if (sp === undefined) sp = " "; return o.split(sp).filter(function (x) { return x !== ""; }); }
      case "components": { var cp = L("separatedBy"); return o.split(cp === undefined ? " " : cp); }
      case "replacingOccurrences": return o.split(fmt(L("of"))).join(fmt(L("with")));
      case "append": setBack(o + fmt(A(0))); return;
      case "reversed": return Array.from(o).reverse().join("");
      case "prefix": return Array.from(o).slice(0, A(0)).join("");
      case "suffix": { var ch = Array.from(o); return ch.slice(Math.max(0, ch.length - A(0))).join(""); }
      case "dropFirst": return Array.from(o).slice(A(0) === undefined ? 1 : A(0)).join("");
      case "dropLast": { var dl = Array.from(o); return dl.slice(0, Math.max(0, dl.length - (A(0) === undefined ? 1 : A(0)))).join(""); }
      case "filter": { var sfl = needFn(); return Array.from(o).filter(function (x) { return truthy(call(sfl, x)); }).join(""); }
      case "map": { var smp = needFn(); return Array.from(o).map(function (x) { return call(smp, x); }); }
      case "removeAll": setBack(""); return;
    }
  }
  if (typeof o === "number") {
    switch (name) {
      case "rounded": return Math.round(o);
      case "formatted": return formatNumber(o, A(0));
      case "isMultiple": return o % L("of") === 0;
    }
  }
  if (o === null || o === undefined) throw SprigError("Tried to call “." + name + "()” on nil. Use ?. or if let to handle a missing value", line);
  throw SprigError(cap(typeName(o)) + " has no method “" + name + "()”", line);
};

AP.assignTo = function (node, v, env, line) {
  if (node.k === "id") {
    var e = env.find(node.name);
    if (!e) throw SprigError("Can’t find anything called “" + node.name + "”", line);
    if (e.consts && e.consts.has(node.name)) throw SprigError("“" + node.name + "” is a let constant. Declare it with var or @State to change it", line);
    var cur = e.vars.get(node.name);
    if (isBinding(cur)) cur.set(v); else e.vars.set(node.name, v);
    return;
  }
  if (node.k === "mem") { this.setField(this.eval(node.o, env), node.name, v, line); return; }
  if (node.k === "idx") {
    var obj = this.eval(node.o, env), i = this.eval(node.i, env);
    if (Array.isArray(obj)) {
      if (typeof i !== "number" || i < 0 || i >= obj.length) throw SprigError("Index " + fmt(i) + " is out of range (count is " + obj.length + ")", line);
      obj[i] = v; return;
    }
    if (isDict(obj)) { if (v === null) delete obj[fmt(i)]; else obj[fmt(i)] = v; return; }
    throw SprigError("Can’t use [ ] to change " + typeName(obj), line);
  }
  throw SprigError("Can’t assign to that", line);
};

AP.evalConds = function (conds, env, target) {
  for (var i = 0; i < conds.length; i++) {
    var c = conds[i], v = this.eval(c.e, target);
    if (c.bind) { if (v === null || v === undefined) return false; target.vars.set(c.bind, isBinding(v) ? v.get() : v); }
    else if (c.pat) { if (!this.match(c.pat, v, target)) return false; }
    else if (!truthy(v)) return false;
  }
  return true;
};
AP.match = function (p, v, env) {
  switch (p.k) {
    case "any": return true;
    case "bindp": env.vars.set(p.name, v); return true;
    case "enumbind":
      if (!isEnum(v) || v.name !== p.name) return false;
      p.binds.forEach(function (b, i) { if (b) env.vars.set(b, v.args && v.args[i] ? v.args[i].value : null); });
      return true;
    case "val": {
      var pv = this.eval(p.e, env);
      if (isRange(pv) && typeof v === "number") return v >= pv.lo && (pv.incl ? v <= pv.hi : v < pv.hi);
      if (isEnum(pv) && isEnum(v)) return pv.name === v.name;
      return eq(pv, v);
    }
  }
  return false;
};
AP.pickCase = function (s, env) {
  var subj = this.eval(s.subj, env);
  for (var i = 0; i < s.cases.length; i++) {
    var c = s.cases[i], e2 = new Env(env);
    for (var j = 0; j < c.pats.length; j++) {
      if (this.match(c.pats[j], subj, e2) && (!c.where || truthy(this.eval(c.where, e2)))) return { c: c, env: e2, i: i };
    }
  }
  return null;
};
AP.execSwitch = function (s, env, asExpr) {
  var hit = this.pickCase(s, env);
  if (!hit) return;
  var b = hit.c.body;
  if (asExpr && b.length === 1 && b[0].k === "expr") return new Signal("value", this.eval(b[0].e, hit.env));
  var r = this.execBlock(b, hit.env);
  return r && r.kind === "break" ? undefined : r;
};
AP.execIf = function (s, env, asExpr) {
  var e2 = new Env(env);
  var b = this.evalConds(s.conds, env, e2) ? s.then : s.els;
  if (!b) return;
  if (asExpr && b.length === 1) {
    if (b[0].k === "expr") return new Signal("value", this.eval(b[0].e, e2));
    if (b[0].k === "if") return this.execIf(b[0], e2, true);
  }
  return this.execBlock(b, e2);
};

AP.execBlock = function (stmts, env) {
  for (var i = 0; i < stmts.length; i++) { var r = this.exec(stmts[i], env); if (r) return r; }
};
AP.exec = function (s, env) {
  this.tick(s.line);
  switch (s.k) {
    case "expr": this.eval(s.e, env); return;
    case "nop": return;
    case "assign": {
      var v = this.eval(s.v, env);
      if (s.op !== "=") v = arith(s.op.charAt(0), this.eval(s.target, env), v, s.line);
      else v = isBinding(v) || K(v, "object") ? v : clone(v);
      this.assignTo(s.target, v, env, s.line); return;
    }
    case "decl":
      if (s.names) { var tv = destructure(this.eval(s.init, env)); s.names.forEach(function (nm, i) { env.vars.set(nm, tv[i]); }); return; }
      env.vars.set(s.name, s.init ? clone(this.eval(s.init, env)) : null);
      if (s.isLet) (env.consts = env.consts || new Set()).add(s.name);
      return;
    case "if": return this.execIf(s, env, false);
    case "guard": if (!this.evalConds(s.conds, env, env)) { var gr = this.execBlock(s.els, new Env(env)); return gr || new Signal("return"); } return;
    case "switch": return this.execSwitch(s, env, false);
    case "for": {
      var items = toArray(this.eval(s.it, env), s.line);
      for (var i = 0; i < items.length; i++) {
        var e2 = new Env(env);
        if (s.names.length === 1) e2.vars.set(s.names[0], items[i]);
        else { var parts = destructure(items[i]); s.names.forEach(function (nm, k) { e2.vars.set(nm, parts[k]); }); }
        if (s.where && !truthy(this.eval(s.where, e2))) continue;
        var r = this.execBlock(s.body, e2);
        if (r) { if (r.kind === "break") break; if (r.kind === "continue") continue; return r; }
      }
      return;
    }
    case "while": {
      for (;;) {
        var we = new Env(env);
        if (!this.evalConds(s.conds, env, we)) break;
        var wr = this.execBlock(s.body, we);
        if (wr) { if (wr.kind === "break") break; if (wr.kind === "continue") continue; return wr; }
      }
      return;
    }
    case "repeat": {
      do {
        var rr = this.execBlock(s.body, new Env(env));
        if (rr) { if (rr.kind === "break") break; if (rr.kind === "continue") continue; return rr; }
      } while (truthy(this.eval(s.cond, env)));
      return;
    }
    case "return": return new Signal("return", s.v ? this.eval(s.v, env) : undefined);
    case "break": return new Signal("break");
    case "continue": return new Signal("continue");
    case "block": return this.execBlock(s.body, new Env(env));
    case "anim": this.animPending = animSpec(s.args.length ? this.eval(s.args[0].value, env) : null); return this.execBlock(s.body, new Env(env));
    case "throw": throw SprigError("Uncaught error: " + fmt(this.eval(s.v, env)), s.line);
  }
};

/* ---------------- Building view trees ---------------- */
AP.scope = function () { return this.scopes[this.scopes.length - 1]; };
AP.pushScope = function (seg) { this.scopes.push({ key: this.scope().key + "/" + seg, counts: {} }); };
AP.nodeKey = function (line) { var s = this.scope(); s.lines = s.lines || {}; s.lines[line] = (s.lines[line] || 0) + 1; return s.key + "|" + line + "#" + s.lines[line]; };
AP.scopeKey = function (name) { var s = this.scope(); s.counts[name] = (s.counts[name] || 0) + 1; return s.key + "/" + name + "#" + s.counts[name]; };
AP.idOf = function (elem, j, idE, env) {
  try {
    if (idE && idE.k === "keypath") { var v = this.walkKeyPath(elem, idE.path, null); return typeof v === "object" && v !== null ? j : fmt(v); }
    if (isInst(elem) && hasOwn(elem.f, "id")) return fmt(elem.f.id);
    if (isInst(elem) && this.typeOfValue(elem).computed.id) return fmt(this.getMember(elem, "id", null));
    if (isDict(elem) && hasOwn(elem, "id")) return fmt(elem.id);
    if (isEnum(elem)) return elem.name;
    if (typeof elem === "string" || typeof elem === "number") return fmt(elem);
  } catch (e) {}
  return String(j);
};
AP.pushEnvMods = function (mods) {
  var n = 0, self = this;
  mods.forEach(function (m) {
    if (m.name !== "environment" && m.name !== "environmentObject") return;
    var v = m.args.length ? m.args[m.args.length - 1].value : null;
    if (isInst(v)) { self.envObjs.push(v); n++; }
  });
  return n;
};
AP.popEnv = function (n) { if (n) this.envObjs.splice(this.envObjs.length - n, n); };
AP.envObject = function (typeName, line) {
  var tn = String(typeName || "").replace(/\?$/, "");
  for (var i = this.envObjs.length - 1; i >= 0; i--) if (this.envObjs[i].type.name === tn) return this.envObjs[i];
  throw SprigError("No “" + tn + "” in the environment. Add .environment(" + tn.charAt(0).toLowerCase() + tn.slice(1) + ") to a view above this one", line);
};
AP.envValue = function (p, line) {
  var a = p.wargs && p.wargs.length ? this.eval(p.wargs[0].value, this.globals) : undefined;
  if (K(a, "type")) return this.envObject(a.def.name, line);
  var key = K(a, "keypath") ? a.path[a.path.length - 1] : null, self = this;
  switch (key) {
    case "dismiss": var dctx = this.present[this.present.length - 1]; var d = function () { if (dctx) dctx.close(); }; return d;
    case "isPresented": return this.present.length > 0;
    case "colorScheme": {
      var dark = false;
      try { var th = document.documentElement.getAttribute("data-theme"); dark = th ? th === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches; } catch (e) {}
      return mkEnum(dark ? "dark" : "light");
    }
    case "openURL": return function (args) { try { window.open(fmt(posArg(args, 0)), "_blank", "noopener"); } catch (e) {} };
    case "horizontalSizeClass": case "verticalSizeClass": return mkEnum("compact");
    case "locale": return "en";
  }
  return null;
};

AP.buildViews = function (items, env, out) {
  out = out || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    this.tick(it.line);
    if (it.k === "if") {
      var e2 = new Env(env), ok = this.evalConds(it.conds, env, e2), b = ok ? it.then : it.els;
      if (b) { this.pushScope("if" + it.line + (ok ? "a" : "b")); try { this.buildViews(b, e2, out); } finally { this.scopes.pop(); } }
    } else if (it.k === "switch") {
      var hit = this.pickCase(it, env);
      if (hit) { this.pushScope("sw" + it.line + ":" + hit.i); try { this.buildViews(hit.c.body, hit.env, out); } finally { this.scopes.pop(); } }
    } else if (it.k === "let") {
      var v = this.eval(it.init, env);
      env = new Env(env); env.vars.set(it.name, v);
    } else if (it.k === "foreach") {
      var srcV = this.eval(it.src, env), bindMode = it.src.k === "bind";
      var arr = bindMode ? toArray(isBinding(srcV) ? srcV.get() : srcV, it.line) : toArray(srcV, it.line);
      var ps = it.params, start = out.length;
      for (var j = 0; j < arr.length; j++) {
        var e3 = new Env(env), elem = arr[j];
        if (bindMode) {
          (function (src, idx, e) {
            var b2 = { __k: "binding", get: function () { var a = src.get(); return a[idx]; }, set: function (x) { var a = src.get(); a[idx] = x; } };
            ps.forEach(function (p) { var nm = p.charAt(0) === "$" ? p.slice(1) : p; e.vars.set(nm, b2); });
          })(srcV, j, e3);
        } else if (ps.length >= 2) { var parts = destructure(elem); ps.forEach(function (p, k) { e3.vars.set(p, parts[k]); }); }
        else if (ps.length === 1) e3.vars.set(ps[0], elem);
        e3.vars.set("$0", elem);
        this.pushScope("fe" + it.line + "[" + this.idOf(elem, j, it.idE, env) + "]");
        try { this.buildViews(it.body, e3, out); } finally { this.scopes.pop(); }
      }
      if (it.mods && it.mods.length) {
        var fm = this.evalMods(it.mods, env);
        for (var q = start; q < out.length; q++) out[q] = Object.assign({}, out[q], { mods: out[q].mods.concat(fm), fe: { src: srcV, index: q - start } });
      }
    } else if (it.k === "concat") {
      var parts = [];
      for (var c2 = 0; c2 < it.items.length; c2++) this.buildViews([it.items[c2]], env, parts);
      out.push({ type: "TextJoin", args: [], children: parts, slots: {}, mods: [], line: it.line });
    } else this.buildView(it, env, out);
  }
  return out;
};
AP.lazyViews = function (c, env) { return { __k: "closure", params: (c.params || []).map(function (p) { return { name: p, label: null, def: null }; }), body: c.body, env: env, view: true }; };
AP.evalMods = function (mods, env) {
  var self = this;
  return mods.map(function (m, idx) {
    var closure = null, slots = null, lazy = LAZY_MODS[m.name];
    var args = self.evalArgs(m.args, env);
    if (m.closure) {
      if (m.closure.kind === "action") closure = self.eval(m.closure.fn, env);
      else if (lazy) closure = self.lazyViews(m.closure, env);
      else closure = { views: self.buildViews(m.closure.body, new Env(env)) };
    }
    if (m.slots) { slots = {}; for (var k in m.slots) slots[k] = lazy ? self.lazyViews(m.slots[k], env) : self.buildViews(m.slots[k].body, new Env(env)); }
    var em = { name: m.name, args: args, closure: closure, slots: slots, line: m.line };
    self.modEffects(em, idx);
    return em;
  });
};
AP.modEffects = function (m, idx) {
  var key = this.scope().key + ":" + m.line + ":" + idx, A = function (i) { return posArg(m.args, i); }, L = function (l) { return argL(m.args, l); };
  switch (m.name) {
    case "onChange": {
      var v = L("of"); if (v === undefined) v = A(0);
      var has = this.changeMem.has(key), prev = this.changeMem.get(key);
      this.changeSeen.add(key); this.changeMem.set(key, clone(v));
      if (!m.closure) break;
      var np = m.closure.params ? m.closure.params.length : 0;
      if ((has && !eq(prev, v)) || (!has && truthy(L("initial")))) this.pendingAppear.push({ fn: m.closure, args: np >= 2 ? [has ? prev : v, v] : np === 1 ? [v] : [] });
      break;
    }
    case "onReceive": { var t = A(0); if (K(t, "timer") && m.closure) this.timerSeen.set(key, { every: t.every, fn: m.closure }); break; }
    case "animation": {
      var av = L("value");
      if (av === undefined) break;
      var ak = "anim" + key, had = this.changeMem.has(ak), pv = this.changeMem.get(ak);
      this.changeMem.set(ak, clone(av)); this.changeSeen.add(ak);
      if (had && !eq(pv, av)) this.animPending = this.animPending || animSpec(A(0));
      break;
    }
    case "navigationDestination": {
      var nav = this.navs[this.navs.length - 1];
      if (!nav) { this.warn("navigationDestination needs a NavigationStack around it", m.line); break; }
      var pres = L("isPresented");
      if (pres !== undefined) { var pb = toBinding(pres); if (pb && truthy(pb.get())) nav.extra.push({ fn: m.closure, close: function () { pb.set(false); } }); }
      else { var tn = typeKeyName(L("for")); if (tn) nav.dests[tn] = m.closure; }
      break;
    }
    case "sheet": case "fullScreenCover": case "popover": this.presentSheet(m); break;
    case "alert": case "confirmationDialog": this.presentAlert(m); break;
  }
};
AP.presentSheet = function (m) {
  var self = this, ip = argL(m.args, "isPresented"), item = argL(m.args, "item"), fn = m.closure, onD = argL(m.args, "onDismiss");
  if (!fn) return;
  var b = toBinding(ip !== undefined ? ip : item);
  if (!b) return;
  var v = b.get();
  if (ip !== undefined ? !truthy(v) : (v === null || v === undefined)) return;
  var close = function () { b.set(ip !== undefined ? false : null); if (onD) self.runAction(onD); };
  this.present.push({ close: close }); this.pushScope("sheet" + m.line);
  var nodes;
  try { nodes = this.callFn(fn, ip !== undefined ? [] : [{ label: null, value: v }], m.line).nodes; }
  finally { this.scopes.pop(); this.present.pop(); }
  this.overlays.push({ kind: "sheet", full: m.name === "fullScreenCover", nodes: nodes, close: close, line: m.line });
};
AP.presentAlert = function (m) {
  var ip = toBinding(argL(m.args, "isPresented"));
  if (!ip || !truthy(ip.get())) return;
  var title = posArg(m.args, 0), presenting = argL(m.args, "presenting");
  if (isViews(title)) title = textOfNodes(title.nodes);
  var data = presenting !== undefined ? [{ label: null, value: presenting }] : [];
  var actions = m.closure ? this.callFn(m.closure, data, m.line).nodes : [];
  var message = m.slots && m.slots.message ? this.callFn(m.slots.message, data, m.line).nodes : [];
  var tv = argL(m.args, "titleVisibility");
  this.overlays.push({ kind: m.name === "alert" ? "alert" : "dialog", title: title === undefined ? "" : fmt(title), actions: actions, message: message,
    close: function () { ip.set(false); }, showTitle: m.name === "alert" || (isEnum(tv) && tv.name === "visible") });
};
AP.pushViews = function (vs, mods, out, line) {
  if (mods.length) out.push({ type: "VStack", args: [], children: vs, slots: {}, mods: mods, line: line });
  else Array.prototype.push.apply(out, vs);
};
AP.buildView = function (it, env, out) {
  var mods = this.evalMods(it.mods, env);
  var se = env.find(it.name);
  if (se && !(this.prog.types[it.name] && se === this.globals) && !VIEW_TYPES[it.name]) {
    var sv = se.vars.get(it.name);
    if (isViews(sv) && !it.args.length) { this.pushViews(sv.nodes, mods, out, it.line); return; }
    if (isClosure(sv) && sv.view) { var r = this.callFn(sv, this.evalArgs(it.args, env), it.line); this.pushViews(r.nodes, mods, out, it.line); return; }
  }
  if (!this.prog.types[it.name] && !this.prog.views[it.name]) {
    switch (it.name) {
      case "NavigationStack": case "NavigationView": case "NavigationSplitView": this.buildNav(it, env, out, mods); return;
      case "NavigationLink": this.buildLink(it, env, out, mods); return;
      case "TabView": this.buildTabs(it, env, out, mods); return;
      case "GeometryReader": case "ScrollViewReader": case "TimelineView": this.buildProxyView(it, env, out, mods); return;
      case "List":
        var lc = it.closures.filter(function (c) { return c.kind === "views" && !c.label && c.params && c.params.length; })[0];
        if (lc && it.args.length) {
          var idA = it.args.filter(function (a) { return a.label === "id"; })[0];
          var feItem = { k: "foreach", src: it.args.filter(function (a) { return !a.label; })[0].value, params: lc.params, idE: idA ? idA.value : null, body: lc.body, mods: [], line: it.line };
          var rest = Object.assign({}, it, { args: it.args.filter(function (a) { return a.label && a.label !== "id"; }), closures: [{ kind: "views", body: [feItem], params: [] }], mods: [] });
          var tmp = []; this.buildView(rest, env, tmp); tmp[0].mods = mods; out.push(tmp[0]); return;
        }
    }
  }
  var td = this.prog.types[it.name];
  if (td) {
    if (!td.isView) throw SprigError("“" + it.name + "” isn’t a view. Add “: View” and a body to show it", it.line);
    this.buildStructView(td, it, env, out, mods);
    return;
  }
  var custom = this.prog.views[it.name];
  if (custom) {
    if (++this.vdepth > 60) throw SprigError("Views are nested too deeply. Does “" + it.name + "” contain itself?", it.line);
    try {
      var args = this.evalArgs(it.args, env), ce = new Env(this.globals), vc = null;
      for (var c = 0; c < it.closures.length; c++) if (it.closures[c].kind === "views" && !it.closures[c].label) vc = it.closures[c];
      var content = { __k: "views", nodes: vc ? this.buildViews(vc.body, new Env(env)) : [] };
      if (vc && custom.params.some(function (p) { return p.name === "content"; })) args.push({ label: "content", value: content });
      bindParams(this, ce, custom.params, args, it.line, it.name);
      ce.vars.set("content", content);
      this.pushScope(it.name + "#" + (this.scope().counts[it.name] = (this.scope().counts[it.name] || 0) + 1));
      var body;
      try { body = this.buildViews(custom.body, ce); } finally { this.scopes.pop(); }
      if (body.length === 1) out.push(mods.length ? Object.assign({}, body[0], { mods: body[0].mods.concat(mods) }) : body[0]);
      else out.push({ type: "VStack", args: [], children: body, slots: {}, mods: mods, line: it.line });
    } finally { this.vdepth--; }
    return;
  }
  if (!VIEW_TYPES[it.name]) {
    var hint = "";
    if (/^[a-z]/.test(it.name)) hint = env.find(it.name) ? ". To run code, put it inside an action like Button(\"Go\") { … }" : ". View names start with a capital letter";
    throw SprigError("Unknown view “" + it.name + "”" + hint, it.line);
  }
  var node = { type: it.name, args: this.evalArgs(it.args, env), children: [], slots: {}, action: null, mods: mods, line: it.line, key: this.nodeKey(it.line) };
  var pushed = this.pushEnvMods(mods);
  try {
    for (var k = 0; k < it.closures.length; k++) {
      var cl = it.closures[k];
      if (cl.kind === "action") node.action = this.eval(cl.fn, env);
      else if (cl.label) node.slots[cl.label] = this.buildViews(cl.body, new Env(env));
      else node.children = this.buildViews(cl.body, new Env(env));
    }
  } finally { this.popEnv(pushed); }
  out.push(node);
};
AP.buildNav = function (it, env, out, mods) {
  var self = this, key = this.scopeKey("Nav"), store = this.viewStates.get(key) || { path: [] };
  this.viewStates.set(key, store); this.touched.add(key);
  var args = this.evalArgs(it.args, env), pb = toBinding(argL(args, "path"));
  var nav = { key: key, links: {}, dests: {}, extra: [], store: store, pb: pb };
  nav.entries = function () { return pb ? toArray(pb.get() || []) : store.path; };
  nav.push = function (e) {
    self.navAnim = { key: key, dir: 1 };
    if (pb && !(isDict(e) && e.__navlink)) { var arr = pb.get(); if (Array.isArray(arr)) { arr.push(e); pb.set(arr); } }
    else { store.path.push(e); self.requestRender(); }
  };
  nav.pop = function (depth) {
    self.navAnim = { key: key, dir: -1 };
    if (pb) { var arr = pb.get(); if (Array.isArray(arr)) { arr.length = Math.max(0, depth - 1); pb.set(arr); } }
    else { store.path.length = Math.max(0, depth - 1); self.requestRender(); }
  };
  var pushed = this.pushEnvMods(mods);
  this.navs.push(nav); this.scopes.push({ key: key, counts: {} });
  var screens = [];
  try {
    var main = null, detail = null;
    it.closures.forEach(function (c) { if (c.kind === "views" && !c.label) main = c; else if (c.label === "detail") detail = c; else if (c.label === "content" && !detail) detail = c; });
    screens.push({ nodes: main ? this.buildViews(main.body, new Env(env)) : [], detail: detail ? this.buildViews(detail.body, new Env(env)) : null });
    var entries = nav.entries();
    if (pb && store.path.length) entries = entries.concat(store.path);
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i], nodes = null;
      this.present.push({ close: (function (d) { return function () { nav.pop(d); }; })(i + 1) });
      this.pushScope("screen" + i + ":" + (isDict(entry) && entry.__navlink ? entry.key : this.idOf(entry, i)));
      try {
        if (isDict(entry) && entry.__navlink) { var bld = nav.links[entry.key]; if (bld) nodes = bld(); }
        else {
          var keys = valueTypeKeys(entry, this), d = null;
          for (var q = 0; q < keys.length && !d; q++) d = nav.dests[keys[q]];
          if (d) nodes = this.callFn(d, [{ label: null, value: entry }], it.line).nodes;
          else this.warn("No navigationDestination(for:) matches " + typeName(entry), it.line);
        }
      } finally { this.scopes.pop(); this.present.pop(); }
      if (!nodes) { if (!pb) store.path.length = i; break; }
      screens.push({ nodes: nodes });
    }
    for (var x = 0; x < nav.extra.length; x++) {
      var ex = nav.extra[x];
      this.present.push({ close: ex.close }); this.pushScope("extra" + x);
      try { screens.push({ nodes: this.callFn(ex.fn, [], it.line).nodes, close: ex.close }); } finally { this.scopes.pop(); this.present.pop(); }
    }
  } finally { this.navs.pop(); this.scopes.pop(); this.popEnv(pushed); }
  out.push({ type: "NavStack", key: key, args: [], children: [], slots: {}, screens: screens, nav: nav, split: it.name === "NavigationSplitView", mods: mods, line: it.line });
};
AP.buildLink = function (it, env, out, mods) {
  var self = this, args = this.evalArgs(it.args, env), nav = this.navs[this.navs.length - 1];
  var title = posArg(args, 0), value = argL(args, "value"), destArg = argL(args, "destination");
  var main = null, labelSlot = null, destSlot = null;
  it.closures.forEach(function (c) { if (c.kind !== "views") return; if (!c.label) main = c; else if (c.label === "label") labelSlot = c; else if (c.label === "destination") destSlot = c; });
  var labelNodes;
  if (title !== undefined && !isViews(title)) { labelNodes = [{ type: "Text", args: [{ label: null, value: title }], children: [], slots: {}, mods: [], line: it.line }]; if (main && !destSlot) destSlot = main; }
  else if (labelSlot) { labelNodes = this.buildViews(labelSlot.body, new Env(env)); if (main && !destSlot) destSlot = main; }
  else labelNodes = main ? this.buildViews(main.body, new Env(env)) : [];
  var builder = null;
  if (isViews(destArg)) builder = function () { return destArg.nodes; };
  else if (destSlot) builder = function () { return self.buildViews(destSlot.body, new Env(env)); };
  var linkKey = this.scopeKey("NavLink"), onTap = null;
  if (nav) {
    if (builder) { nav.links[linkKey] = builder; onTap = function () { nav.push({ __navlink: true, key: linkKey }); }; }
    else if (value !== undefined) { var vv = clone(value); onTap = function () { nav.push(clone(vv)); }; }
  } else this.warn("NavigationLink only works inside a NavigationStack", it.line);
  out.push({ type: "NavLink", key: linkKey, args: args, children: labelNodes, slots: {}, mods: mods, onTap: onTap, line: it.line });
};
AP.buildTabs = function (it, env, out, mods) {
  var self = this, key = this.scopeKey("Tabs"), store = this.viewStates.get(key) || { sel: undefined };
  this.viewStates.set(key, store); this.touched.add(key);
  var args = this.evalArgs(it.args, env), sb = toBinding(argL(args, "selection"));
  var main = null;
  it.closures.forEach(function (c) { if (c.kind === "views" && !c.label) main = c; });
  this.scopes.push({ key: key, counts: {} });
  var kids, envPushed = this.pushEnvMods(mods);
  try { kids = main ? this.buildViews(main.body, new Env(env)) : []; } finally { this.scopes.pop(); this.popEnv(envPushed); }
  var modArg = function (ms, name) { for (var i = 0; i < ms.length; i++) if (ms[i].name === name) return posArg(ms[i].args, 0); return undefined; };
  var tabs = kids.map(function (c, i) {
    if (c.type === "Tab") { var tv = argL(c.args, "value"); return { title: posArg(c.args, 0), icon: argL(c.args, "systemImage"), value: tv === undefined ? i : tv, content: c.children, badge: modArg(c.mods, "badge"), labelNodes: null }; }
    var tabItem = null, tag;
    var rest = c.mods.filter(function (m) { if (m.name === "tabItem") { tabItem = m.closure && m.closure.views; return false; } if (m.name === "tag") tag = posArg(m.args, 0); return true; });
    return { labelNodes: tabItem || [], value: tag === undefined ? i : tag, content: [Object.assign({}, c, { mods: rest })], badge: modArg(c.mods, "badge") };
  });
  var sel = sb ? sb.get() : store.sel;
  if (tabs.length && !tabs.some(function (t) { return eq(t.value, sel); })) sel = tabs[0].value;
  var select = function (v) { if (sb) sb.set(v); else { store.sel = v; self.requestRender(); } };
  out.push({ type: "TabView", key: key, args: args, children: [], slots: {}, tabs: tabs, selected: sel, select: select, mods: mods, line: it.line });
};
AP.buildProxyView = function (it, env, out, mods) {
  var self = this, main = null;
  it.closures.forEach(function (c) { if (c.kind === "views" && !c.label) main = c; });
  var e2 = new Env(env), p = main && main.params && main.params[0], proxy;
  if (it.name === "GeometryReader") {
    var w = Math.max(100, (this.mount.clientWidth || 375) - 32), h = Math.max(100, (this.mount.clientHeight || 640) - 40);
    proxy = { size: { width: w, height: h }, safeAreaInsets: { top: 0, bottom: 0, leading: 0, trailing: 0 } };
    proxy.frame = function () { return { minX: 0, minY: 0, maxX: w, maxY: h, midX: w / 2, midY: h / 2, width: w, height: h, size: { width: w, height: h } }; };
  } else if (it.name === "ScrollViewReader") {
    proxy = {};
    proxy.scrollTo = function (a) {
      var id = fmt(posArg(a, 0));
      setTimeout(function () {
        var t = null;
        [self.rootEl, self.layerEl].forEach(function (r) { Array.prototype.forEach.call(r.querySelectorAll("[data-sid]"), function (x) { if (x.getAttribute("data-sid") === id) t = x; }); });
        if (t && t.scrollIntoView) t.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 0);
    };
  } else {
    var sch = posArg(this.evalArgs(it.args, env), 0), every = 1;
    if (isEnum(sch)) { if (sch.name === "periodic") every = argL(sch.args, "by") || 1; else if (sch.name === "everyMinute") every = 60; else if (sch.name === "animation") every = 1 / 30; }
    this.timerSeen.set(this.scope().key + ":tl" + it.line, { every: every, fn: null });
    proxy = { date: mkDate(Date.now()) };
  }
  if (p) e2.vars.set(p, proxy);
  var pxPushed = this.pushEnvMods(mods), nodes;
  try { nodes = main ? this.buildViews(main.body, e2) : []; } finally { this.popEnv(pxPushed); }
  out.push({ type: it.name === "GeometryReader" ? "VStack" : "Group", args: it.name === "GeometryReader" ? [{ label: "alignment", value: mkEnum("leading") }] : [], children: nodes, slots: {}, mods: mods, line: it.line, geo: it.name === "GeometryReader" });
};
AP.buildStructView = function (td, it, env, out, mods) {
  if (++this.vdepth > 60) throw SprigError("Views are nested too deeply. Does “" + it.name + "” contain itself?", it.line);
  try {
    var self = this, args = this.evalArgs(it.args, env);
    it.closures.forEach(function (c) {
      if (c.kind !== "views") return;
      args.push({ label: c.label || "content", value: { __k: "views", nodes: self.buildViews(c.body, new Env(env)) } });
    });
    var pushed = this.pushEnvMods(mods);
    try {
    var key = this.scopeKey(td.name), store = this.viewStates.get(key), fresh = !store;
    if (fresh) store = {};
    var inst = { __k: "struct", type: td, f: {}, store: store, persist: null, fresh: fresh };
    var stateNames = {};
    td.props.forEach(function (p) {
      if (STATE_W[p.wrapper]) {
        stateNames[p.name] = 1;
        if (p.wrapper === "AppStorage" || p.wrapper === "SceneStorage") (inst.persist = inst.persist || {})[p.name] = "sprig:as:" + fmt(p.wargs.length ? self.eval(p.wargs[0].value, self.globals) : p.name);
        if (hasOwn(store, p.name)) return;
        var a = argL(args, p.name); if (a === undefined) a = argL(args, "_" + p.name);
        var v = a !== undefined ? a : (p.def ? self.eval(p.def, self.globals) : (p.wrapper === "FocusState" ? (p.optional ? null : false) : null));
        if (inst.persist && inst.persist[p.name]) { try { var raw = localStorage.getItem(inst.persist[p.name]); if (raw !== null) v = JSON.parse(raw); } catch (e) {} }
        store[p.name] = isBinding(v) || K(v, "object") ? v : clone(v);
      } else if (p.wrapper === "Namespace") inst.f[p.name] = key + "#" + p.name;
      else if (p.wrapper === "Environment") inst.f[p.name] = self.envValue(p, it.line);
      else if (p.wrapper === "EnvironmentObject") inst.f[p.name] = self.envObject(p.type, it.line);
    });
    var rest = args.filter(function (a) { return !(a.label && (stateNames[a.label] || stateNames[a.label.replace(/^_/, "")])); });
    this.initInstance(inst, td, rest, it.line, true);
    inst.fresh = false;
    this.viewStates.set(key, store); this.touched.add(key);
    var body = td.computed.body;
    if (!body) throw SprigError("“" + td.name + "” needs a body, like var body: some View { Text(\"Hi\") }", td.line);
    this.scopes.push({ key: key, counts: {} });
    var nodes;
    try { nodes = this.buildViews(body.body, new Env(this.selfEnv(inst))); }
    finally { this.scopes.pop(); }
    } finally { this.popEnv(pushed); }
    if (nodes.length === 1) out.push(mods.length ? Object.assign({}, nodes[0], { mods: nodes[0].mods.concat(mods) }) : nodes[0]);
    else out.push({ type: td.isApp ? "Group" : "VStack", args: [], children: nodes, slots: {}, mods: mods, line: it.line });
  } finally { this.vdepth--; }
};


/* ---------------- Rendering ---------------- */
var STACK_AL = { leading: "flex-start", center: "center", trailing: "flex-end", top: "flex-start", bottom: "flex-end", firstTextBaseline: "baseline", lastTextBaseline: "last baseline" };
var FRAME_AL = { center: ["center", "center"], leading: ["flex-start", "center"], trailing: ["flex-end", "center"], top: ["center", "flex-start"], bottom: ["center", "flex-end"], topLeading: ["flex-start", "flex-start"], topTrailing: ["flex-end", "flex-start"], bottomLeading: ["flex-start", "flex-end"], bottomTrailing: ["flex-end", "flex-end"] };
var TEXT_AL = { leading: "left", center: "center", trailing: "right" };

function needBinding(b, label, node) { var bb = toBinding(b); if (!bb) throw SprigError(node.type + " needs a binding, like " + label + ": $name", node.line); return bb; }
function textOf(node) {
  if (node.type === "Text" || node.type === "Label") return fmt(posArg(node.args, 0));
  return null;
}

AP.renderKids = function (list, axis) { var self = this; return list.map(function (c) { return self.renderNode(c, axis); }); };

AP.renderNode = function (node, axis) {
  var self = this, a = node.args;
  var P = function (i) { return posArg(a, i); }, L = function (l) { return argL(a, l); };
  var e, flex = false, painted = false;
  var append = function (parent, kids) { kids.forEach(function (k) { parent.appendChild(k); }); return kids; };
  var mods = node.mods;
  switch (node.type) {
    case "NavStack": e = this.renderNav(node); flex = true; break;
    case "TabView": e = this.renderTabs(node); flex = true; break;
    case "NavLink": {
      e = el("button", "sp-navlink"); e.type = "button";
      var nl = el("span", "sp-navlink-label");
      append(nl, this.renderKids(node.children, "h"));
      var chev = el("span", "sp-chev"); chev.textContent = "›";
      e.appendChild(nl); e.appendChild(chev);
      if (node.onTap) e.onclick = function (ev) { ev.stopPropagation(); node.onTap(); };
      break;
    }
    case "LazyVGrid": case "LazyHGrid": {
      e = el("div", "sp-grid");
      var vert = node.type === "LazyVGrid", gitems = toArray(L(vert ? "columns" : "rows") || [], node.line);
      var tpl = gitems.map(gridTrack).join(" ") || "minmax(0,1fr)";
      var g0 = gitems[0], cg = g0 && g0.spacing !== undefined && g0.spacing !== null ? g0.spacing : 8, gsp = L("spacing");
      if (vert) { e.style.gridTemplateColumns = tpl; e.style.columnGap = cg + "px"; e.style.rowGap = (gsp === undefined ? 8 : gsp) + "px"; }
      else { e.style.gridTemplateRows = tpl; e.style.gridAutoFlow = "column"; e.style.gridAutoColumns = "max-content"; e.style.rowGap = cg + "px"; e.style.columnGap = (gsp === undefined ? 8 : gsp) + "px"; }
      append(e, this.renderKids(node.children, "g"));
      flex = vert;
      break;
    }
    case "Grid": {
      e = el("div", "sp-grid");
      var gcols = 1;
      node.children.forEach(function (c) { if (c.type === "GridRow") gcols = Math.max(gcols, c.children.length); });
      e.style.gridTemplateColumns = "repeat(" + gcols + ", auto)";
      var ghs = L("horizontalSpacing"), gvs = L("verticalSpacing");
      e.style.columnGap = (ghs === undefined ? 8 : ghs) + "px"; e.style.rowGap = (gvs === undefined ? 8 : gvs) + "px";
      var gal = L("alignment"); if (isEnum(gal) && FRAME_AL[gal.name]) { e.style.justifyItems = FRAME_AL[gal.name][0].replace("flex-", ""); e.style.alignItems = FRAME_AL[gal.name][1].replace("flex-", ""); }
      node.children.forEach(function (c) {
        if (c.type === "GridRow" && !c.mods.length) self.renderKids(c.children, "g").forEach(function (k) { e.appendChild(k); });
        else { var full = self.renderNode(c, "g"); full.style.gridColumn = "1 / -1"; e.appendChild(full); }
      });
      flex = true;
      break;
    }
    case "Menu": {
      e = el("details", "sp-menu");
      var sm = el("summary", "sp-btn");
      if (P(0) !== undefined && !isViews(P(0))) sm.textContent = fmt(P(0));
      else if (node.slots.label) append(sm, this.renderKids(node.slots.label, "h"));
      var mp = el("div", "sp-menu-panel");
      append(mp, this.renderKids(node.children, "v"));
      e.appendChild(sm); e.appendChild(mp);
      e.ontoggle = function (ev) {
        var d = ev.currentTarget; if (!d.open) return;
        var r = d.firstChild.getBoundingClientRect(), pnl = d.lastChild, vw = window.innerWidth, vh = window.innerHeight;
        pnl.style.left = "0px"; pnl.style.top = "0px";
        var pw = pnl.offsetWidth, ph = pnl.offsetHeight;
        var left = Math.min(Math.max(8, r.left), vw - pw - 8), top = r.bottom + 6;
        if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 6);
        pnl.style.left = left + "px"; pnl.style.top = top + "px";
      };
      break;
    }
    case "DisclosureGroup": {
      e = el("details", "sp-disclosure");
      var exB = toBinding(L("isExpanded"));
      if (exB) { e.setAttribute("data-ctl", ""); if (truthy(exB.get())) e.setAttribute("open", ""); e.ontoggle = function (ev) { var o = ev.currentTarget.open; if (o !== truthy(exB.get())) exB.set(o); }; }
      var dsu = el("summary");
      if (P(0) !== undefined && !isViews(P(0))) dsu.textContent = fmt(P(0)); else if (node.slots.label) append(dsu, this.renderKids(node.slots.label, "h"));
      var din = el("div", "sp-v"); din.style.alignItems = "stretch"; din.style.gap = "8px"; din.style.paddingTop = "10px";
      append(din, this.renderKids(node.children, "v"));
      e.appendChild(dsu); e.appendChild(din);
      flex = true;
      break;
    }
    case "GroupBox": {
      e = el("div", "sp-groupbox");
      if (P(0) !== undefined && !isViews(P(0))) { var gbl = el("div", "sp-groupbox-label"); gbl.textContent = fmt(P(0)); e.appendChild(gbl); }
      else if (node.slots.label) { var gbl2 = el("div", "sp-groupbox-label"); append(gbl2, this.renderKids(node.slots.label, "h")); e.appendChild(gbl2); }
      append(e, this.renderKids(node.children, "v"));
      flex = true; painted = true;
      break;
    }
    case "DatePicker": {
      var dB = needBinding(L("selection"), "selection", node), comps = L("displayedComponents");
      var cn = comps === undefined ? ["date", "hourAndMinute"] : (Array.isArray(comps) ? comps : [comps]).map(function (c) { return c && c.name; });
      var hasD = cn.indexOf("date") >= 0, hasT = cn.indexOf("hourAndMinute") >= 0;
      var dtype = hasD && hasT ? "datetime-local" : hasT ? "time" : "date";
      e = el("label", "sp-toggle");
      var dlb = el("span", "sp-toggle-label"); dlb.textContent = P(0) !== undefined ? fmt(P(0)) : "";
      var din2 = el("input", "sp-date"); din2.type = dtype;
      var dcur = dB.get(); din2.value = dateInputValue(new Date(K(dcur, "date") ? dcur.t : Date.now()), dtype);
      din2.onchange = function (ev) { var v = ev.currentTarget.value; if (!v) return; var cur = dB.get(); dB.set(mkDate(parseDateInput(v, dtype, K(cur, "date") ? cur.t : Date.now()))); };
      e.appendChild(dlb); e.appendChild(din2);
      flex = true;
      break;
    }
    case "ColorPicker": {
      var cB = needBinding(L("selection"), "selection", node);
      e = el("label", "sp-toggle");
      var clb = el("span", "sp-toggle-label"); clb.textContent = P(0) !== undefined ? fmt(P(0)) : "";
      var cin = el("input", "sp-colorwell"); cin.type = "color"; cin.value = toHex(cB.get());
      cin.oninput = function (ev) { cB.set(ev.currentTarget.value); };
      e.appendChild(clb); e.appendChild(cin);
      flex = true;
      break;
    }
    case "Gauge": {
      var gV = Number(L("value")) || 0, gR = L("in") || { lo: 0, hi: 1 };
      e = el("div", "sp-v"); e.style.alignItems = "stretch"; e.style.gap = "6px";
      if (node.children.length) { var glab = el("div", "sp-h"); append(glab, this.renderKids(node.children, "h")); e.appendChild(glab); }
      var gbar = el("div", "sp-progress"), gfill = el("div", "sp-progress-bar");
      gfill.style.width = Math.max(0, Math.min(100, (gV - gR.lo) / ((gR.hi - gR.lo) || 1) * 100)) + "%";
      gbar.appendChild(gfill); e.appendChild(gbar);
      flex = true;
      break;
    }
    case "ContentUnavailableView": {
      e = el("div", "sp-unavail");
      var usi = L("systemImage");
      if (usi !== undefined) { var uic = el("span", "sp-icon sp-unavail-icon"), ur = resolveSF(usi); if (ur) uic.innerHTML = iconSVG(ur); e.appendChild(uic); }
      var ut = el("div", "sp-unavail-title"); ut.textContent = P(0) === undefined ? "" : fmt(P(0)); e.appendChild(ut);
      var ud = L("description");
      if (ud !== undefined) { var udd = el("div", "sp-unavail-desc"); if (isViews(ud)) append(udd, this.renderKids(ud.nodes, "i")); else udd.textContent = fmt(ud); e.appendChild(udd); }
      if (node.slots.actions) { var ua = el("div", "sp-v"); append(ua, this.renderKids(node.slots.actions, "v")); e.appendChild(ua); }
      flex = true;
      break;
    }
    case "LabeledContent": {
      e = el("div", "sp-labeled");
      var lk = el("span", "sp-text"); lk.textContent = P(0) === undefined ? "" : fmt(P(0));
      var lv = el("span", "sp-val"), lvv = L("value");
      if (lvv !== undefined) lv.textContent = L("format") !== undefined && typeof lvv === "number" ? formatNumber(lvv, L("format")) : fmt(lvv);
      else append(lv, this.renderKids(node.children, "h"));
      e.appendChild(lk); e.appendChild(lv);
      flex = true;
      break;
    }
    case "ShareLink": {
      e = el("button", "sp-btn"); e.type = "button";
      var shItem = L("item");
      if (node.children.length) append(e, this.renderKids(node.children, "h"));
      else { var shi = el("span", "sp-icon"), shr = resolveSF("square.and.arrow.up"); if (shr) shi.innerHTML = iconSVG(shr); var sht = el("span"); sht.textContent = P(0) !== undefined ? fmt(P(0)) : "Share"; e.appendChild(shi); e.appendChild(sht); }
      e.onclick = function (ev) { ev.stopPropagation(); var sv = fmt(shItem); try { if (navigator.share) navigator.share(/^https?:/.test(sv) ? { url: sv } : { text: sv }); else if (navigator.clipboard) navigator.clipboard.writeText(sv); } catch (x) {} };
      break;
    }
    case "EditButton": e = el("button", "sp-btn"); e.type = "button"; e.textContent = "Edit"; break;
    case "AsyncImage": { var au = L("url"); e = el("img", "sp-img"); e.src = au === undefined || au === null ? "" : fmt(au); e.alt = ""; break; }
    case "AnyView": case "ViewThatFits": case "ToolbarItem": case "ToolbarItemGroup": case "Tab": {
      e = el("div", mods.length ? "sp-v" : "sp-group");
      var anyKids = node.type === "AnyView" ? (isViews(P(0)) ? P(0).nodes : []) : node.type === "ViewThatFits" ? node.children.slice(0, 1) : node.children;
      var ak2 = append(e, this.renderKids(anyKids, mods.length ? "v" : axis));
      flex = ak2.some(function (k) { return k.__flex; });
      break;
    }
    case "TextJoin": { e = el("span", "sp-textjoin"); append(e, this.renderKids(node.children, "i")); break; }
    case "VStack": case "LazyVStack": case "NavigationStack": case "NavigationView": {
      e = el("div", "sp-v");
      var sp = L("spacing"); e.style.gap = (sp === undefined ? 8 : sp) + "px";
      var al = L("alignment"); if (al) e.style.alignItems = STACK_AL[al.name] || "center";
      var vk = append(e, this.renderKids(node.children, "v"));
      flex = node.geo || node.type.indexOf("Navigation") === 0 || vk.some(function (k) { return k.__flex; });
      break;
    }
    case "HStack": case "LazyHStack": case "ControlGroup": case "GridRow": {
      e = el("div", "sp-h");
      var hs = L("spacing"); e.style.gap = (hs === undefined ? 8 : hs) + "px";
      var hal = L("alignment"); if (hal) e.style.alignItems = STACK_AL[hal.name] || "center";
      var hk = append(e, this.renderKids(node.children, "h"));
      flex = hk.some(function (k) { return k.__flex; });
      break;
    }
    case "ZStack": {
      e = el("div", "sp-z");
      var zal = L("alignment"); if (zal && FRAME_AL[zal.name]) { e.style.justifyItems = FRAME_AL[zal.name][0]; e.style.alignItems = FRAME_AL[zal.name][1]; }
      var zk = append(e, this.renderKids(node.children, "z"));
      flex = zk.some(function (k) { return k.__flex; });
      break;
    }
    case "Group": case "EmptyView": case "WindowGroup": {
      e = el("div", mods.length ? "sp-v" : "sp-group");
      var gk = append(e, this.renderKids(node.children, mods.length ? "v" : axis));
      flex = gk.some(function (k) { return k.__flex; });
      break;
    }
    case "Text": {
      e = el("span", "sp-text");
      var tv = P(0); if (tv === undefined) tv = L("verbatim");
      if (K(tv, "date")) {
        var tst = L("style"), tsn = isEnum(tst) ? tst.name : "";
        e.textContent = tsn === "time" ? formatDate(tv.t, [{ label: "time", value: mkEnum("shortened") }]) : tsn === "date" ? formatDate(tv.t, [{ label: "date", value: mkEnum("long") }]) : tsn === "relative" ? relativeDate(tv.t) : fmt(tv);
      } else {
        var tfmt = L("format");
        e.textContent = tv === undefined ? "" : (tfmt !== undefined && typeof tv === "number" ? formatNumber(tv, tfmt) : fmt(tv));
      }
      break;
    }
    case "Label": {
      e = el("span", "sp-label");
      if (node.slots.icon || (P(0) === undefined && node.children.length)) {
        var lic = el("span", "sp-icon"); append(lic, this.renderKids(node.slots.icon || [], "h"));
        var ltt = el("span", "sp-text"); append(ltt, this.renderKids(node.children, "h"));
        e.appendChild(lic); e.appendChild(ltt);
        break;
      }
      var ic = el("span", "sp-icon"), lref = iconRef(a);
      if (lref && lref.ref) ic.innerHTML = iconSVG(lref.ref);
      else if (lref) { ic.textContent = "●"; this.warn("No icon named “" + lref.name + "”", node.line); }
      else ic.textContent = fmt(L("image") === undefined ? "" : L("image"));
      var lt = el("span", "sp-text"); lt.textContent = fmt(P(0) === undefined ? "" : P(0));
      e.appendChild(ic); e.appendChild(lt);
      break;
    }
    case "Image": {
      var iref = iconRef(a);
      if (iref) {
        e = el("span", "sp-icon"); e.setAttribute("role", "img"); e.setAttribute("aria-label", iref.name.replace(/[.-]/g, " "));
        if (iref.ref) e.innerHTML = iconSVG(iref.ref);
        else { e.textContent = "●"; this.warn("No icon named “" + iref.name + "”", node.line); }
      } else {
        var isrc = fmt(P(0) === undefined ? "" : P(0));
        if (/^(https?:|data:|\/|\.\/)/.test(isrc)) { e = el("img", "sp-img"); e.src = isrc; e.alt = ""; }
        else { e = el("span", "sp-icon"); e.textContent = isrc; }
      }
      break;
    }
    case "Button": {
      e = el("button", "sp-btn"); e.type = "button";
      var title = P(0), action = node.action || L("action");
      if (title !== undefined && (typeof title === "string" || typeof title === "number")) e.textContent = fmt(title);
      else append(e, this.renderKids(node.children.length ? node.children : (node.slots.label || []), "h"));
      var role = L("role"); if (isEnum(role) && role.name === "destructive") e.classList.add("sp-destructive");
      e.onclick = function (ev) {
        ev.stopPropagation();
        var dm = ev.currentTarget.closest && ev.currentTarget.closest("details.sp-menu"); if (dm) dm.open = false;
        if (action) self.runAction(action);
      };
      break;
    }
    case "TextField": case "SecureField": case "TextEditor": {
      var tb = needBinding(L("text"), "text", node);
      if (node.type === "TextEditor") e = el("textarea", "sp-field sp-editor");
      else { e = el("input", "sp-field"); e.type = node.type === "SecureField" ? "password" : "text"; e.setAttribute("autocomplete", "off"); }
      var ph = P(0); if (ph !== undefined && node.type !== "TextEditor") e.placeholder = fmt(ph);
      var tcur = tb.get(); e.value = tcur === null || tcur === undefined ? "" : fmt(tcur);
      e.oninput = function (ev) {
        var cur = tb.get(), val = ev.currentTarget.value;
        if (typeof cur === "number") { var nv = parseFloat(val); if (isNaN(nv)) return; val = nv; }
        tb.set(val);
      };
      flex = true; painted = true;
      break;
    }
    case "Toggle": {
      var ob = needBinding(L("isOn"), "isOn", node);
      e = el("label", "sp-toggle");
      var tl = el("span", "sp-toggle-label");
      if (P(0) !== undefined) tl.textContent = fmt(P(0)); else append(tl, this.renderKids(node.children, "h"));
      var sw = el("input", "sp-switch"); sw.type = "checkbox"; sw.setAttribute("role", "switch"); sw.checked = truthy(ob.get());
      sw.onchange = function (ev) { ob.set(ev.currentTarget.checked); };
      e.appendChild(tl); e.appendChild(sw);
      flex = true;
      break;
    }
    case "Slider": {
      var sb = needBinding(L("value"), "value", node);
      var rng = L("in") || { __k: "range", lo: 0, hi: 1, incl: true };
      if (!isRange(rng)) throw SprigError("Slider’s in: needs a range, like in: 0...100", node.line);
      e = el("input", "sp-slider"); e.type = "range";
      e.min = String(rng.lo); e.max = String(rng.hi);
      var st = L("step"); e.step = st === undefined ? "any" : String(st);
      e.value = String(sb.get());
      e.oninput = function (ev) { sb.set(parseFloat(ev.currentTarget.value)); };
      flex = true; painted = true;
      break;
    }
    case "Stepper": {
      var stb = needBinding(L("value"), "value", node);
      var sr = L("in"), step = L("step") === undefined ? 1 : L("step"), sv = Number(stb.get()) || 0;
      e = el("div", "sp-stepper");
      var sl = el("span", "sp-text");
      if (P(0) !== undefined) sl.textContent = fmt(P(0)); else append(sl, this.renderKids(node.children, "h"));
      var ctl = el("span", "sp-stepper-ctl");
      var minus = el("button"); minus.type = "button"; minus.textContent = "−"; minus.setAttribute("aria-label", "Decrease");
      var plus = el("button"); plus.type = "button"; plus.textContent = "+"; plus.setAttribute("aria-label", "Increase");
      if (sr && isRange(sr)) { minus.disabled = sv - step < sr.lo; plus.disabled = sv + step > (sr.incl ? sr.hi : sr.hi - 1); }
      minus.onclick = function (ev) { ev.stopPropagation(); stb.set((Number(stb.get()) || 0) - step); };
      plus.onclick = function (ev) { ev.stopPropagation(); stb.set((Number(stb.get()) || 0) + step); };
      ctl.appendChild(minus); ctl.appendChild(plus);
      e.appendChild(sl); e.appendChild(ctl);
      flex = true;
      break;
    }
    case "Picker": {
      var pb = needBinding(L("selection"), "selection", node);
      var opts = node.children.map(function (c) {
        var tag; c.mods.forEach(function (m) { if (m.name === "tag") tag = posArg(m.args, 0); });
        var label = textOf(c);
        if (tag === undefined) tag = posArg(c.args, 0);
        return { value: tag, label: label !== null ? label : fmt(tag) };
      });
      var style = null; mods.forEach(function (m) { if (m.name === "pickerStyle") style = (posArg(m.args, 0) || {}).name; });
      var curSel = pb.get();
      if (style === "menu" || style === "wheel" || style === "navigationLink") {
        e = el("select", "sp-field sp-select");
        opts.forEach(function (o, i) { var op = el("option"); op.value = String(i); op.textContent = o.label; e.appendChild(op); });
        var idx = opts.findIndex(function (o) { return eq(o.value, curSel); });
        e.value = String(idx < 0 ? 0 : idx);
        e.onchange = function (ev) { pb.set(opts[Number(ev.currentTarget.value)].value); };
        painted = true;
      } else {
        e = el("div", "sp-seg"); e.setAttribute("role", "radiogroup");
        opts.forEach(function (o) {
          var b = el("button"); b.type = "button"; b.textContent = o.label;
          var on = eq(o.value, curSel); if (on) b.className = "on";
          b.setAttribute("aria-checked", on ? "true" : "false"); b.setAttribute("role", "radio");
          b.onclick = function (ev) { ev.stopPropagation(); pb.set(o.value); };
          e.appendChild(b);
        });
        painted = true;
      }
      flex = true;
      break;
    }
    case "Spacer": {
      e = el("div", "sp-spacer");
      var ml = L("minLength"); if (ml !== undefined) { e.style.minWidth = ml + "px"; e.style.minHeight = ml + "px"; }
      flex = axis === "h";
      break;
    }
    case "Divider": e = el("div", axis === "h" ? "sp-divider sp-divider-v" : "sp-divider"); flex = axis !== "h"; break;
    case "List": case "Form": e = this.renderList(node); flex = true; break;
    case "Section": e = this.renderSection(node, false); flex = true; break;
    case "ScrollView": {
      var horiz = isEnum(P(0)) && P(0).name === "horizontal";
      e = el("div", "sp-scroll");
      var inner = el("div", horiz ? "sp-h" : "sp-v"); inner.style.gap = "8px";
      if (horiz) inner.style.width = "max-content";
      append(inner, this.renderKids(node.children, horiz ? "h" : "v"));
      e.appendChild(inner);
      flex = true;
      break;
    }
    case "Link": {
      e = el("a", "sp-link");
      var dst = L("destination"); e.href = dst === undefined ? "#" : fmt(dst);
      e.target = "_blank"; e.rel = "noopener noreferrer";
      if (P(0) !== undefined) e.textContent = fmt(P(0)); else append(e, this.renderKids(node.children, "h"));
      break;
    }
    case "ProgressView": {
      var pv = L("value");
      if (pv === undefined || pv === null) e = el("div", "sp-spinner");
      else {
        var tot = L("total") || 1;
        e = el("div", "sp-progress");
        var bar = el("div", "sp-progress-bar");
        bar.style.width = Math.max(0, Math.min(100, (Number(pv) / tot) * 100)) + "%";
        e.appendChild(bar); flex = true; painted = true;
      }
      if (P(0) !== undefined) {
        var wrapP = el("div", "sp-v"); wrapP.style.alignItems = "stretch"; wrapP.style.gap = "6px";
        var pl = el("span", "sp-text"); pl.textContent = fmt(P(0));
        wrapP.appendChild(pl); wrapP.appendChild(e); e = wrapP; painted = false;
      }
      break;
    }
    case "Rectangle": case "Circle": case "Capsule": case "RoundedRectangle": case "Ellipse": {
      e = el("div", "sp-shape");
      if (node.type === "Circle") e.classList.add("sp-circle");
      if (node.type === "Ellipse") e.style.borderRadius = "50%";
      if (node.type === "Capsule") e.style.borderRadius = "9999px";
      if (node.type === "RoundedRectangle") e.style.borderRadius = (L("cornerRadius") || 8) + "px";
      flex = true; painted = true;
      break;
    }
    case "Color": {
      var col = P(0);
      if (col === undefined && mods.length && COLORS[mods[0].name] && !mods[0].args.length) { col = mkEnum(mods[0].name); mods = mods.slice(1); }
      e = el("div", "sp-shape"); e.style.background = cssColor(col, node.line);
      flex = true; painted = true;
      break;
    }
    default: throw SprigError("“" + node.type + "” isn’t supported yet", node.line);
  }
  e.__flex = flex;
  var out = this.applyMods(e, mods, node, painted);
  if (out.__flex) {
    if (axis === "v") out.style.alignSelf = "stretch";
    else if (axis === "h") { out.style.flex = "1 1 0"; out.style.minWidth = "0"; }
    else if (axis === "z" || axis === "g") out.style.justifySelf = "stretch";
  }
  if (node.key !== undefined) out.__key = node.key;
  if (out.__vgrow) {
    if (axis === "v") out.style.flex = "1 1 0";
    else if (axis === "h" || axis === "z") out.style.alignSelf = "stretch";
  }
  return out;
};

AP.makeRow = function (c) {
  var self = this, row = el("div", "sp-row"), content = this.renderNode(c, "h"), acts = [];
  c.mods.forEach(function (m) {
    if (m.name === "swipeActions" && m.closure && m.closure.views) m.closure.views.forEach(function (b) { acts.push({ node: b }); });
    if (m.name === "onDelete") { var fn = m.closure || posArg(m.args, 0) || argL(m.args, "perform"); if (fn && c.fe) acts.push({ del: fn, index: c.fe.index }); }
  });
  if (!acts.length) { row.appendChild(content); return row; }
  row.className = "sp-row sp-swipe";
  var main = el("div", "sp-swipe-main"), side = el("div", "sp-swipe-actions");
  main.appendChild(content);
  acts.forEach(function (a) {
    if (a.del) {
      var b = el("button", "sp-btn sp-swipe-btn sp-destructive"); b.type = "button"; b.textContent = "Delete";
      b.onclick = function (ev) { ev.stopPropagation(); self.runAction(a.del, [[a.index]]); };
      side.appendChild(b);
    } else { var bn = self.renderNode(a.node, "h"); bn.classList.add("sp-swipe-btn"); side.appendChild(bn); }
  });
  row.appendChild(main); row.appendChild(side);
  return row;
};
AP.renderList = function (node) {
  var self = this, e = el("div", "sp-list"), card = null;
  node.children.forEach(function (c) {
    if (c.type === "Section") { card = null; e.appendChild(self.renderSection(c, true)); return; }
    if (!card) { card = el("div", "sp-card"); e.appendChild(card); }
    card.appendChild(self.makeRow(c));
  });
  return e;
};
AP.renderSection = function (node, inList) {
  var self = this, s = el("div", "sp-section");
  var header = posArg(node.args, 0); if (header === undefined) header = argL(node.args, "header");
  var addPart = function (val, slot, cls) {
    if (val === undefined && !slot) return;
    var h = el("div", cls);
    if (isViews(val)) self.renderKids(val.nodes, "i").forEach(function (k) { h.appendChild(k); });
    else if (val !== undefined) h.textContent = fmt(val);
    else self.renderKids(slot, "h").forEach(function (k) { h.appendChild(k); });
    s.appendChild(h);
  };
  addPart(header, node.slots.header, "sp-section-header");
  var body = el("div", inList ? "sp-card" : "sp-v");
  if (!inList) { body.style.alignItems = "stretch"; body.style.gap = "8px"; }
  node.children.forEach(function (c) { body.appendChild(inList ? self.makeRow(c) : self.renderNode(c, "v")); });
  s.appendChild(body);
  addPart(argL(node.args, "footer"), node.slots.footer, "sp-section-footer");
  return s;
};

/* Navigation, tabs, toolbars and presented views */
function isLeadingPlacement(p) { return p === "topBarLeading" || p === "navigationBarLeading" || p === "cancellationAction" || p === "leading"; }
AP.renderToolbarRow = function (items) {
  var self = this, bar = el("div", "sp-toolbar-row"), l = el("div", "sp-nb-side"), r = el("div", "sp-nb-side sp-nb-right");
  items.forEach(function (t) { var tgt = isLeadingPlacement(t.placement) ? l : r; t.nodes.forEach(function (n) { tgt.appendChild(self.renderNode(n, "h")); }); });
  bar.appendChild(l); bar.appendChild(r);
  return bar;
};
AP.renderScreen = function (nodes, cls) {
  var self = this, body = el("div", cls || "sp-screen");
  var saveT = this.navTitle, saveTb = this.toolbar, saveM = this.titleMode;
  this.navTitle = null; this.toolbar = []; this.titleMode = null;
  if (isFlush(nodes)) body.classList.add("sp-flush");
  var kids = nodes.map(function (n) { return self.renderNode(n, "v"); });
  kids.forEach(function (k) { body.appendChild(k); });
  var info = { body: body, title: this.navTitle, toolbar: this.toolbar, mode: this.titleMode };
  this.navTitle = saveT; this.toolbar = saveTb; this.titleMode = saveM;
  return info;
};
AP.renderNav = function (node) {
  var self = this, nav = node.nav, screens = node.screens, depth = screens.length - 1, top = screens[depth];
  var id = this.navIds.get(nav.key);
  if (id === undefined) { id = ++this.navSeq; this.navIds.set(nav.key, id); }
  var info = this.renderScreen(top.nodes);
  if (depth === 0 && top.detail && top.detail.length) {
    var det = this.renderScreen(top.detail, "sp-v");
    det.body.style.alignSelf = "stretch"; det.body.style.gap = "16px";
    var dv = el("div", "sp-divider"); dv.style.alignSelf = "stretch";
    info.body.appendChild(dv); info.body.appendChild(det.body);
  }
  info.body.setAttribute("data-navscreen", String(id));
  info.body.setAttribute("data-depth", String(depth));
  var wrap = el("div", "sp-nav"), bar = el("div", "sp-navbar"), left = el("div", "sp-nb-side"), mid = el("div", "sp-nb-title"), right = el("div", "sp-nb-side sp-nb-right");
  var bottom = [];
  if (depth > 0) {
    var back = el("button", "sp-back"); back.type = "button";
    var chev = el("span", "sp-back-chev"); chev.textContent = "‹";
    var bl = el("span"); bl.textContent = findTitle(screens[depth - 1].nodes) || "Back";
    back.appendChild(chev); back.appendChild(bl);
    back.onclick = function (ev) { ev.stopPropagation(); if (top.close) top.close(); else nav.pop(depth); };
    left.appendChild(back);
  }
  info.toolbar.forEach(function (t) {
    var tgt = isLeadingPlacement(t.placement) ? left : t.placement === "principal" ? mid : t.placement === "bottomBar" ? null : right;
    t.nodes.forEach(function (n) { var r = self.renderNode(n, "h"); if (tgt) tgt.appendChild(r); else bottom.push(r); });
  });
  var large = info.title && info.mode !== "inline";
  if (info.title && !large && !mid.childNodes.length) mid.textContent = info.title;
  if (!left.childNodes.length && !right.childNodes.length && !mid.childNodes.length) bar.classList.add("sp-navbar-empty");
  bar.appendChild(left); bar.appendChild(mid); bar.appendChild(right);
  wrap.appendChild(bar);
  if (large) { var lt = el("div", "sp-large-title"); lt.textContent = info.title; wrap.appendChild(lt); }
  wrap.appendChild(info.body);
  if (bottom.length) { var bb = el("div", "sp-bottombar"); bottom.forEach(function (x) { bb.appendChild(x); }); wrap.appendChild(bb); }
  if (this.navAnim && this.navAnim.key === nav.key) { this.postAnims.push({ id: id, dir: this.navAnim.dir }); this.navAnim = null; }
  return wrap;
};
AP.renderTabs = function (node) {
  var self = this;
  var page = node.mods.some(function (m) { return m.name === "tabViewStyle" && isEnum(posArg(m.args, 0)) && posArg(m.args, 0).name === "page"; });
  if (page) {
    var w = el("div", "sp-v"), pages = el("div", "sp-pages"), dots = el("div", "sp-dots");
    w.style.alignSelf = "stretch"; w.style.gap = "4px";
    node.tabs.forEach(function (t, i) {
      var pg = el("div", "sp-page");
      t.content.forEach(function (n) { pg.appendChild(self.renderNode(n, "v")); });
      pages.appendChild(pg);
      dots.appendChild(el("span", i === 0 ? "on" : ""));
    });
    pages.onscroll = function (ev) {
      var p = ev.currentTarget, i = Math.round(p.scrollLeft / Math.max(1, p.clientWidth)), ds = p.nextSibling && p.nextSibling.children;
      if (ds) for (var k = 0; k < ds.length; k++) ds[k].className = k === i ? "on" : "";
    };
    w.appendChild(pages); w.appendChild(dots);
    return w;
  }
  var wrap = el("div", "sp-tabs"), bar = el("div", "sp-tabbar");
  var cur = node.tabs.filter(function (t) { return eq(t.value, node.selected); })[0] || node.tabs[0];
  var content = cur ? this.renderScreen(cur.content, "sp-tab-content").body : el("div", "sp-tab-content");
  node.tabs.forEach(function (t) {
    var b = el("button", eq(t.value, node.selected) ? "on" : ""); b.type = "button";
    var icon = t.icon, label = t.title;
    if (t.labelNodes) t.labelNodes.forEach(function (n) {
      if (n.type === "Label") { label = posArg(n.args, 0); icon = argL(n.args, "systemImage"); }
      else if (n.type === "Text") label = posArg(n.args, 0);
      else if (n.type === "Image") icon = argL(n.args, "systemName");
    });
    var ic = el("span", "sp-icon"), ref = icon !== undefined && icon !== null ? resolveSF(icon) : null;
    if (ref) ic.innerHTML = iconSVG(ref); else ic.textContent = "●";
    var tx = el("span"); tx.textContent = label === undefined || label === null ? "" : fmt(label);
    b.appendChild(ic); b.appendChild(tx);
    if (t.badge !== undefined && t.badge !== null && t.badge !== 0 && t.badge !== "") { var bg = el("span", "sp-badge"); bg.textContent = fmt(t.badge); b.appendChild(bg); }
    b.onclick = function (ev) { ev.stopPropagation(); node.select(t.value); };
    bar.appendChild(b);
  });
  wrap.appendChild(content); wrap.appendChild(bar);
  return wrap;
};
AP.renderOverlay = function (o) {
  var self = this, wrap = el("div", "sp-ov"), bd = el("div", "sp-backdrop");
  if (o.kind === "sheet") {
    if (!o.full) { bd.onclick = function () { o.close(); }; wrap.appendChild(bd); }
    var sh = el("div", "sp-sheet" + (o.full ? " full" : ""));
    var det = findModArg(o.nodes, "presentationDetents");
    if (!o.full && det !== undefined) {
      var dl = (Array.isArray(det) ? det : [det]).filter(isEnum);
      if (dl.length && !dl.some(function (d) { return d.name === "large"; })) {
        var d0 = dl[0];
        sh.style.height = d0.name === "medium" ? "50%" : d0.name === "fraction" ? posArg(d0.args, 0) * 100 + "%" : d0.name === "height" ? posArg(d0.args, 0) + "px" : "";
      }
    }
    if (!o.full) sh.appendChild(el("div", "sp-sheet-grab"));
    var info = this.renderScreen(o.nodes, "sp-sheet-body");
    if (info.toolbar.length) info.body.insertBefore(this.renderToolbarRow(info.toolbar), info.body.firstChild);
    if (info.title) { var h = el("div", "sp-navtitle"); h.textContent = info.title; info.body.insertBefore(h, info.body.firstChild); }
    sh.appendChild(info.body);
    wrap.appendChild(sh);
    return wrap;
  }
  wrap.appendChild(bd);
  var btns = [];
  (function collect(nodes) {
    nodes.forEach(function (n) {
      if (n.type === "Button") {
        var t = posArg(n.args, 0), role = argL(n.args, "role");
        btns.push({ title: t !== undefined && !isViews(t) ? fmt(t) : textOfNodes(n.children.length ? n.children : n.slots.label || []), role: isEnum(role) ? role.name : "", action: n.action || argL(n.args, "action") });
      } else collect(n.children || []);
    });
  })(o.actions || []);
  var close = o.close;
  var mk = function (b, extra) {
    var e = el("button", (b.role || "") + (extra ? " " + extra : "")); e.type = "button"; e.textContent = b.title;
    e.onclick = function (ev) { ev.stopPropagation(); close(); if (b.action) self.runAction(b.action); };
    return e;
  };
  var msg = textOfNodes(o.message || []);
  if (o.kind === "alert") {
    if (!btns.length) btns = [{ title: "OK", role: "cancel", action: null }];
    var box = el("div", "sp-alert"), tx = el("div", "sp-alert-text");
    var tt = el("div", "sp-alert-title"); tt.textContent = o.title; tx.appendChild(tt);
    if (msg) { var mm = el("div", "sp-alert-msg"); mm.textContent = msg; tx.appendChild(mm); }
    box.appendChild(tx);
    var row = el("div", "sp-alert-btns" + (btns.length > 2 ? " col" : ""));
    var ordered = btns.length === 2 ? btns.slice().sort(function (a, b) { return (b.role === "cancel") - (a.role === "cancel"); }) : btns.slice().sort(function (a, b) { return (a.role === "cancel") - (b.role === "cancel"); });
    ordered.forEach(function (b) { row.appendChild(mk(b)); });
    box.appendChild(row);
    wrap.appendChild(box);
    return wrap;
  }
  bd.onclick = function () { close(); };
  var dlg = el("div", "sp-dialog"), grp = el("div", "sp-dialog-group");
  if (o.showTitle && o.title) { var dt = el("div", "sp-dialog-title"); dt.textContent = o.title; grp.appendChild(dt); }
  if (msg) { var dm = el("div", "sp-dialog-title"); dm.textContent = msg; grp.appendChild(dm); }
  var cancel = null;
  btns.forEach(function (b) { if (b.role === "cancel") cancel = b; else grp.appendChild(mk(b)); });
  dlg.appendChild(grp);
  var cg = el("div", "sp-dialog-group");
  cg.appendChild(mk(cancel || { title: "Cancel", role: "cancel", action: null }, "bold"));
  dlg.appendChild(cg);
  wrap.appendChild(dlg);
  return wrap;
};
function gridTrack(g) {
  var sz = g && g.size;
  if (!isEnum(sz)) return "minmax(0,1fr)";
  var a = sz.args, mn = argL(a, "minimum"), mx = argL(a, "maximum");
  if (sz.name === "fixed") return posArg(a, 0) + "px";
  if (sz.name === "adaptive") return "repeat(auto-fill, minmax(" + (mn || posArg(a, 0) || 50) + "px, " + (mx && isFinite(mx) ? mx + "px" : "1fr") + "))";
  return "minmax(" + (mn || 0) + "px, " + (mx && isFinite(mx) ? mx + "px" : "1fr") + ")";
}
function pad2(n) { return (n < 10 ? "0" : "") + n; }
function dateInputValue(d, type) {
  var ds = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()), ts = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  return type === "date" ? ds : type === "time" ? ts : ds + "T" + ts;
}
function parseDateInput(v, type, base) {
  var b = new Date(base);
  if (type === "time") { var p = v.split(":"); b.setHours(+p[0], +p[1]); return b.getTime(); }
  if (type === "date") { var q = v.split("-"); b.setFullYear(+q[0], +q[1] - 1, +q[2]); return b.getTime(); }
  return new Date(v).getTime();
}
function toHex(v) {
  var c = isEnum(v) ? COLORS[v.name] : typeof v === "string" ? v : null;
  if (c && /^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
  if (c && /^#[0-9a-f]{3}$/i.test(c)) return ("#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3]).toLowerCase();
  return "#000000";
}

/* Transitions, matched geometry and gestures */
function edgeT(e, flip) {
  var n = isEnum(e) ? e.name : "bottom";
  if (flip) n = { top: "bottom", bottom: "top", leading: "trailing", trailing: "leading" }[n] || n;
  return n === "top" ? "translateY(-100%)" : n === "leading" ? "translateX(-100%)" : n === "trailing" ? "translateX(100%)" : "translateY(100%)";
}
function mergeFrame(a, b) {
  var o = Object.assign({}, a, b);
  var ta = a.transform && a.transform !== "none" ? a.transform : "", tb = b.transform && b.transform !== "none" ? b.transform : "";
  o.transform = (ta + " " + tb).trim() || "none";
  if (a.opacity !== undefined && b.opacity !== undefined) o.opacity = Math.min(a.opacity, b.opacity);
  return o;
}
function trFrames(t, insert) {
  if (!isEnum(t)) return [{ opacity: 0 }, { opacity: 1 }];
  switch (t.name) {
    case "identity": return null;
    case "opacity": return [{ opacity: 0 }, { opacity: 1 }];
    case "scale": { var sc = posArg(t.args, 0); if (sc === undefined) sc = argL(t.args, "scale"); if (sc === undefined) sc = 0; return [{ transform: "scale(" + sc + ")", opacity: 0 }, { transform: "scale(1)", opacity: 1 }]; }
    case "slide": return [{ transform: insert ? "translateX(-100%)" : "translateX(100%)" }, { transform: "none" }];
    case "move": return [{ transform: edgeT(argL(t.args, "edge") || posArg(t.args, 0)) }, { transform: "none" }];
    case "push": return [{ transform: edgeT(argL(t.args, "from"), !insert), opacity: 0 }, { transform: "none", opacity: 1 }];
    case "offset": return [{ transform: "translate(" + (argL(t.args, "x") || 0) + "px," + (argL(t.args, "y") || 0) + "px)" }, { transform: "none" }];
    case "blurReplace": return [{ filter: "blur(8px)", opacity: 0 }, { filter: "blur(0)", opacity: 1 }];
    case "asymmetric": return trFrames(argL(t.args, insert ? "insertion" : "removal"), insert);
    case "combined": {
      var fa = trFrames(t.args[0].value, insert), fb = trFrames(t.args[1].value, insert);
      if (!fa) return fb; if (!fb) return fa;
      return [mergeFrame(fa[0], fb[0]), mergeFrame(fa[1], fb[1])];
    }
  }
  return [{ opacity: 0 }, { opacity: 1 }];
}
function runEnter(list, anim, prevGeo) {
  list.forEach(function (n) {
    if (n.nodeType !== 1 || !n.animate) return;
    var mg = n.hasAttribute("data-mge") ? [n] : Array.prototype.slice.call(n.querySelectorAll("[data-mge]"));
    if (prevGeo && mg.some(function (x) { return prevGeo[x.getAttribute("data-mge")]; })) return;
    var fr = trFrames(n.__tr, true);
    if (fr) n.animate(fr, { duration: anim.dur, easing: anim.ease, delay: anim.delay, fill: "backwards" });
  });
}
function collectMGE(roots) {
  var m = {};
  roots.forEach(function (r) { Array.prototype.forEach.call(r.querySelectorAll("[data-mge]"), function (x) { if (!x.__exiting) m[x.getAttribute("data-mge")] = x.getBoundingClientRect(); }); });
  return m;
}
function playMGE(prev, roots, anim) {
  roots.forEach(function (r) {
    Array.prototype.forEach.call(r.querySelectorAll("[data-mge]"), function (x) {
      var p = prev[x.getAttribute("data-mge")];
      if (!p || x.__exiting || !x.animate) return;
      var n = x.getBoundingClientRect(), dx = p.left - n.left, dy = p.top - n.top, sx = n.width ? p.width / n.width : 1, sy = n.height ? p.height / n.height : 1;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < .01 && Math.abs(sy - 1) < .01) return;
      x.animate([{ transformOrigin: "top left", transform: "translate(" + dx + "px," + dy + "px) scale(" + sx + "," + sy + ")" }, { transformOrigin: "top left", transform: "none" }], { duration: anim.dur, easing: anim.ease });
    });
  });
}
var dragStates = new WeakMap();
AP.attachGesture = function (cur, g, line) {
  var self = this;
  if (!K(g, "gesture")) return;
  if (g.kind === "tap") {
    var tf = g.ended; if (!tf) return;
    cur.classList.add("sp-tap");
    if (g.count >= 2) cur.ondblclick = function (ev) { ev.stopPropagation(); self.runAction(tf); };
    else cur.onclick = function (ev) { ev.stopPropagation(); self.runAction(tf); };
    return;
  }
  if (g.kind === "long") {
    var lf = g.ended; if (!lf) return;
    cur.onpointerdown = function (ev) { var t = ev.currentTarget; dragStates.set(t, { timer: setTimeout(function () { self.runAction(lf); }, g.dur * 1000) }); };
    cur.onpointerup = cur.onpointercancel = function (ev) { var st = dragStates.get(ev.currentTarget); if (st) { clearTimeout(st.timer); dragStates.delete(ev.currentTarget); } };
    return;
  }
  if (g.kind !== "drag") { this.warn((g.name || "This gesture") + " isn’t supported yet", line); return; }
  cur.style.touchAction = "none"; cur.classList.add("sp-drag");
  var val = function (st, ev) {
    var r = st.rect, now = ev.timeStamp || Date.now(), dt = Math.max(1, now - st.lt) / 1000;
    var dx = ev.clientX - st.x, dy = ev.clientY - st.y, vx = (ev.clientX - st.lx) / dt, vy = (ev.clientY - st.ly) / dt;
    st.lx = ev.clientX; st.ly = ev.clientY; st.lt = now;
    return { translation: { width: dx, height: dy }, location: { x: ev.clientX - r.left, y: ev.clientY - r.top }, startLocation: { x: st.x - r.left, y: st.y - r.top },
      velocity: { width: vx, height: vy }, predictedEndTranslation: { width: dx + vx * 0.25, height: dy + vy * 0.25 }, time: mkDate(Date.now()) };
  };
  cur.onpointerdown = function (ev) {
    var t = ev.currentTarget;
    dragStates.set(t, { x: ev.clientX, y: ev.clientY, lx: ev.clientX, ly: ev.clientY, lt: ev.timeStamp || Date.now(), id: ev.pointerId, active: false, rect: t.getBoundingClientRect() });
    try { t.setPointerCapture(ev.pointerId); } catch (e) {}
  };
  cur.onpointermove = function (ev) {
    var t = ev.currentTarget, st = dragStates.get(t);
    if (!st || st.id !== ev.pointerId || st.timer) return;
    if (!st.active) { if (Math.sqrt(Math.pow(ev.clientX - st.x, 2) + Math.pow(ev.clientY - st.y, 2)) < g.min) return; st.active = true; if (g.upd) st.init = g.upd.get(); }
    var v = val(st, ev);
    if (g.updFn && g.upd) self.runAction(g.updFn, [v, g.upd, null]);
    if (g.changed) self.runAction(g.changed, [v]);
  };
  cur.onpointerup = cur.onpointercancel = function (ev) {
    var t = ev.currentTarget, st = dragStates.get(t);
    if (!st) return;
    dragStates.delete(t);
    if (!st.active) return;
    var v = val(st, ev);
    if (g.upd) g.upd.set(st.init);
    if (g.ended) self.runAction(g.ended, [v]);
  };
};

function setFont(e, f, line) {
  if (!isEnum(f)) throw SprigError("font() needs a style like .title or .system(size: 20)", line);
  if (FONTS[f.name]) { e.style.fontSize = FONTS[f.name][0] + "px"; e.style.fontWeight = String(FONTS[f.name][1]); }
  else if (f.name === "system" && isEnum(posArg(f.args, 0)) && FONTS[posArg(f.args, 0).name]) {
    var base = FONTS[posArg(f.args, 0).name]; e.style.fontSize = base[0] + "px"; e.style.fontWeight = String(base[1]);
    var w0 = argL(f.args, "weight"); if (isEnum(w0)) e.style.fontWeight = String(WEIGHTS[w0.name] || 400);
    var d0 = argL(f.args, "design"); if (isEnum(d0) && DESIGNS[d0.name] !== undefined) e.style.fontFamily = DESIGNS[d0.name];
  }
  else if (f.name === "system" || f.name === "custom") {
    var size = argL(f.args, "size"); if (size === undefined) size = posArg(f.args, f.name === "custom" ? 1 : 0);
    if (size !== undefined) e.style.fontSize = size + "px";
    var w = argL(f.args, "weight"); if (isEnum(w)) e.style.fontWeight = String(WEIGHTS[w.name] || 400);
    var d = argL(f.args, "design"); if (isEnum(d) && DESIGNS[d.name]) e.style.fontFamily = DESIGNS[d.name];
    if (f.name === "custom") e.style.fontFamily = '"' + fmt(posArg(f.args, 0)) + '", system-ui, sans-serif';
  } else throw SprigError("Unknown font “." + f.name + "”. Try .title, .headline, .body or .caption", line);
  if (f.weight) e.style.fontWeight = String(f.weight);
  if (f.italic) e.style.fontStyle = "italic";
  if (f.mono) e.style.fontFamily = DESIGNS.monospaced;
}

AP.applyMods = function (base, mods, node, painted) {
  var self = this, cur = base;
  function wrap(cls) {
    var w = el("div", cls || "sp-wrap");
    if (cur.__flex) { cur.style.flex = "1 1 0"; cur.style.alignSelf = "stretch"; cur.style.minWidth = "0"; }
    w.appendChild(cur); w.__flex = cur.__flex; cur = w; painted = false;
    return w;
  }
  function addTransform(t) { cur.style.transform = ((cur.style.transform || "") + " " + t).trim(); }
  function addDeco(d) { var s = cur.style.textDecorationLine || ""; if (s.indexOf(d) < 0) cur.style.textDecorationLine = (s + " " + d).trim(); }
  function each(sel, f) { if (cur.matches && cur.matches(sel)) f(cur); Array.prototype.forEach.call(cur.querySelectorAll(sel), f); }
  for (var i = 0; i < mods.length; i++) {
    var m = mods[i];
    var A = function (k) { return posArg(m.args, k); }, L = function (l) { return argL(m.args, l); };
    switch (m.name) {
      case "padding": {
        if (painted) wrap();
        var edges = "all", len = 16;
        m.args.forEach(function (x) { if (isEnum(x.value)) edges = x.value.name; else if (typeof x.value === "number") len = x.value; });
        var sides = { all: ["Top", "Right", "Bottom", "Left"], horizontal: ["Left", "Right"], vertical: ["Top", "Bottom"], top: ["Top"], bottom: ["Bottom"], leading: ["Left"], trailing: ["Right"] }[edges];
        if (!sides) throw SprigError("padding() edges are .all, .horizontal, .vertical, .top, .bottom, .leading or .trailing", m.line);
        sides.forEach(function (s) { var k = "padding" + s; cur.style[k] = ((parseFloat(cur.style[k]) || 0) + len) + "px"; });
        break;
      }
      case "frame": {
        var w = wrap("sp-frame");
        var W = L("width"), H = L("height"), minW = L("minWidth"), maxW = L("maxWidth"), minH = L("minHeight"), maxH = L("maxHeight"), fal = L("alignment");
        var inf = function (v) { return isEnum(v) && v.name === "infinity"; };
        if (typeof W === "number") { w.style.width = W + "px"; w.style.flex = "none"; w.__fixed = true; w.__flex = false; }
        if (typeof H === "number") { w.style.height = H + "px"; if (!w.__fixed) w.style.flexShrink = "0"; }
        if (typeof minW === "number") w.style.minWidth = minW + "px";
        if (maxW !== undefined && !w.__fixed) { w.__flex = true; if (!inf(maxW)) w.style.maxWidth = maxW + "px"; }
        if (typeof minH === "number") w.style.minHeight = minH + "px";
        if (maxH !== undefined) { if (inf(maxH)) w.__vgrow = true; else w.style.maxHeight = maxH + "px"; }
        if (isEnum(fal) && FRAME_AL[fal.name]) {
          w.style.justifyContent = FRAME_AL[fal.name][0]; w.style.alignItems = FRAME_AL[fal.name][1];
          if (TEXT_AL[fal.name]) w.style.textAlign = TEXT_AL[fal.name];
        }
        break;
      }
      case "background": {
        var bgViews = m.closure && m.closure.views ? m.closure.views : isViews(A(0)) ? A(0).nodes : null;
        if (bgViews) {
          var bz = el("div", "sp-z"); bz.__flex = cur.__flex;
          self.renderKids(bgViews, "z").forEach(function (k) { k.style.justifySelf = "stretch"; k.style.alignSelf = "stretch"; bz.appendChild(k); });
          if (cur.__flex) cur.style.justifySelf = "stretch";
          bz.appendChild(cur); cur = bz; painted = true; break;
        }
        var bg = A(0);
        if (K(bg, "shape")) { cur.style.background = "var(--sp-fg)"; break; }
        cur.style.background = cssColor(bg, m.line);
        if (isEnum(bg) && MATERIALS[bg.name] !== undefined) { cur.style.backdropFilter = "blur(20px) saturate(1.6)"; cur.style.webkitBackdropFilter = "blur(20px) saturate(1.6)"; }
        painted = true; break;
      }
      case "overlay": {
        var ov = m.closure && m.closure.views ? m.closure.views : isViews(A(0)) ? A(0).nodes : null;
        if (!ov) break;
        var oz = el("div", "sp-z"); oz.__flex = cur.__flex;
        if (cur.__flex) cur.style.justifySelf = "stretch";
        oz.appendChild(cur);
        var oal = L("alignment");
        self.renderKids(ov, "z").forEach(function (k) {
          if (isEnum(oal) && FRAME_AL[oal.name]) { k.style.justifySelf = FRAME_AL[oal.name][0].replace("flex-", ""); k.style.alignSelf = FRAME_AL[oal.name][1].replace("flex-", ""); }
          oz.appendChild(k);
        });
        cur = oz; painted = true; break;
      }
      case "foregroundColor": case "foregroundStyle": cur.style.color = cssColor(A(0), m.line); break;
      case "tint": case "accentColor": cur.style.setProperty("--sp-accent", cssColor(A(0), m.line)); break;
      case "fill": cur.style.background = cssColor(A(0), m.line); painted = true; break;
      case "stroke": case "strokeBorder": {
        var lw = L("lineWidth"); cur.style.background = "transparent";
        cur.style.border = (lw === undefined ? 1 : lw) + "px solid " + cssColor(A(0), m.line); painted = true; break;
      }
      case "font": setFont(cur, A(0), m.line); break;
      case "fontWeight": { var fw = A(0); if (isEnum(fw)) cur.style.fontWeight = String(WEIGHTS[fw.name] || 400); break; }
      case "bold": if (A(0) !== false) cur.style.fontWeight = "700"; break;
      case "italic": if (A(0) !== false) cur.style.fontStyle = "italic"; break;
      case "underline": if (A(0) !== false) addDeco("underline"); break;
      case "strikethrough": if (A(0) !== false) addDeco("line-through"); break;
      case "monospaced": cur.style.fontFamily = DESIGNS.monospaced; break;
      case "monospacedDigit": cur.style.fontVariantNumeric = "tabular-nums"; break;
      case "fontDesign": { var fd = A(0); if (isEnum(fd) && DESIGNS[fd.name] !== undefined) cur.style.fontFamily = DESIGNS[fd.name]; break; }
      case "kerning": case "tracking": cur.style.letterSpacing = A(0) + "px"; break;
      case "textCase": { var tc = A(0); cur.style.textTransform = isEnum(tc) && tc.name === "uppercase" ? "uppercase" : isEnum(tc) && tc.name === "lowercase" ? "lowercase" : "none"; break; }
      case "multilineTextAlignment": { var ta = A(0); if (isEnum(ta)) cur.style.textAlign = TEXT_AL[ta.name] || "left"; break; }
      case "lineLimit": { var ll = A(0); if (typeof ll === "number") { cur.style.display = "-webkit-box"; cur.style.webkitLineClamp = String(ll); cur.style.webkitBoxOrient = "vertical"; cur.style.overflow = "hidden"; } break; }
      case "lineSpacing": cur.style.lineHeight = "calc(1.29em + " + A(0) + "px)"; break;
      case "cornerRadius": cur.style.borderRadius = A(0) + "px"; cur.style.overflow = "hidden"; painted = true; break;
      case "clipShape": {
        var cs = A(0), rad = "0";
        if (isViews(cs) && cs.nodes[0]) { var csn = cs.nodes[0]; cs = csn.type === "Circle" ? mkEnum("circle") : csn.type === "Capsule" ? mkEnum("capsule") : csn.type === "Ellipse" ? mkEnum("ellipse") : csn.type === "RoundedRectangle" ? { __k: "shape", shape: "rounded", r: argL(csn.args, "cornerRadius") || 8 } : mkEnum("rect"); }
        var nm = isEnum(cs) ? cs.name : K(cs, "shape") ? cs.shape : null;
        if (nm === "circle" || nm === "ellipse") rad = "50%";
        else if (nm === "capsule") rad = "9999px";
        else if (nm === "rounded" || nm === "rect" && cs.r) rad = (cs.r || 8) + "px";
        else if (isEnum(cs) && cs.name === "rect") rad = (argL(cs.args, "cornerRadius") || 0) + "px";
        cur.style.borderRadius = rad; cur.style.overflow = "hidden"; painted = true; break;
      }
      case "border": { var bw = L("width"); cur.style.border = (bw === undefined ? 1 : bw) + "px solid " + cssColor(A(0), m.line); painted = true; break; }
      case "shadow": {
        var sr = L("radius"); if (sr === undefined) sr = A(0); if (sr === undefined) sr = 6;
        var sc = L("color"), sx = L("x") || 0, sy = L("y") || 0;
        cur.style.boxShadow = sx + "px " + sy + "px " + (sr * 2) + "px " + (sc !== undefined ? cssColor(sc, m.line) : "rgba(0,0,0,.22)");
        painted = true; break;
      }
      case "opacity": cur.style.opacity = String(A(0)); break;
      case "blur": { var br = L("radius"); if (br === undefined) br = A(0); cur.style.filter = ((cur.style.filter || "") + " blur(" + br + "px)").trim(); break; }
      case "grayscale": cur.style.filter = ((cur.style.filter || "") + " grayscale(" + A(0) + ")").trim(); break;
      case "offset": { var od = A(0); if (isDict(od)) addTransform("translate(" + (od.width || od.x || 0) + "px, " + (od.height || od.y || 0) + "px)"); else addTransform("translate(" + (L("x") || 0) + "px, " + (L("y") || 0) + "px)"); break; }
      case "rotationEffect": {
        var ra = A(0), deg = 0;
        if (isEnum(ra)) deg = ra.name === "radians" ? posArg(ra.args, 0) * 180 / Math.PI : posArg(ra.args, 0);
        else if (typeof ra === "number") deg = ra;
        addTransform("rotate(" + deg + "deg)"); break;
      }
      case "scaleEffect": { var sc2 = A(0); if (sc2 === undefined) sc2 = L("scale"); addTransform("scale(" + sc2 + ")"); break; }
      case "zIndex": cur.style.zIndex = String(A(0)); cur.style.position = "relative"; break;
      case "disabled":
        if (truthy(A(0))) each("button, input, select, textarea", function (d) { d.disabled = true; });
        break;
      case "buttonStyle": {
        var bsn = (A(0) || {}).name;
        var cls = { borderedProminent: "sp-prominent", bordered: "sp-bordered", plain: "sp-plain", borderless: null }[bsn];
        if (cls) each(".sp-btn", function (b) { b.classList.add(cls); });
        if (cur.classList.contains("sp-btn") && cls && cls !== "sp-plain") painted = true;
        break;
      }
      case "controlSize": { var csz = (A(0) || {}).name; if (csz === "large" || csz === "extraLarge") each(".sp-btn", function (b) { b.classList.add("sp-large"); }); break; }
      case "onTapGesture": {
        var tf = m.closure || argL(m.args, "perform") || (isClosure(A(0)) ? A(0) : null); if (!tf) break;
        if (L("count") >= 2) cur.ondblclick = function (ev) { ev.stopPropagation(); self.runAction(tf); };
        else cur.onclick = function (ev) { ev.stopPropagation(); self.runAction(tf); };
        cur.classList.add("sp-tap"); break;
      }
      case "onLongPressGesture": {
        var lpf = m.closure || argL(m.args, "perform"); if (!lpf) break;
        var lpd = L("minimumDuration"); self.attachGesture(cur, { __k: "gesture", kind: "long", dur: lpd === undefined ? 0.5 : lpd, ended: lpf }, m.line);
        cur.classList.add("sp-tap"); break;
      }
      case "onSubmit": {
        var sf = m.closure || A(0); if (!sf) break;
        each("input.sp-field", function (inp) { inp.onkeydown = function (ev) { if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); self.runAction(sf); } }; });
        break;
      }
      case "onAppear": case "task": {
        var af = m.closure || A(0);
        var key = node.line + ":" + i;
        if (af && !self.appeared.has(key)) { self.appeared.add(key); self.pendingAppear.push(af); }
        break;
      }
      case "navigationTitle": self.navTitle = fmt(A(0)); break;
      case "transition": cur.__tr = A(0); break;
      case "animation": {
        if (A(0) === null) break;
        var asp = animSpec(A(0));
        cur.classList.add("sp-anim"); cur.style.setProperty("--sp-dur", asp.dur + "ms"); cur.style.setProperty("--sp-ease", asp.ease);
        break;
      }
      case "matchedGeometryEffect": cur.setAttribute("data-mge", fmt(L("id")) + "|" + fmt(L("in"))); break;
      case "id": cur.setAttribute("data-sid", fmt(A(0))); break;
      case "gesture": case "simultaneousGesture": case "highPriorityGesture": self.attachGesture(cur, A(0), m.line); break;
      case "toolbar": {
        (m.closure && m.closure.views || []).forEach(function (n) {
          if (n.type === "ToolbarItem" || n.type === "ToolbarItemGroup") { var pl = argL(n.args, "placement"); self.toolbar.push({ placement: isEnum(pl) ? pl.name : "automatic", nodes: n.children }); }
          else self.toolbar.push({ placement: "automatic", nodes: [n] });
        });
        break;
      }
      case "searchable": {
        var qb = toBinding(L("text")); if (!qb) break;
        var swr = el("div", "sp-search"), sin = el("input", "sp-field sp-search-field");
        sin.type = "search"; sin.placeholder = L("prompt") !== undefined ? fmt(L("prompt")) : "Search";
        var qv = qb.get(); sin.value = qv === null || qv === undefined ? "" : fmt(qv);
        sin.oninput = function (ev) { qb.set(ev.currentTarget.value); };
        swr.appendChild(sin);
        if (cur.__flex) cur.style.alignSelf = "stretch";
        swr.appendChild(cur); swr.__flex = true; cur = swr; painted = false;
        break;
      }
      case "navigationBarTitleDisplayMode": case "toolbarTitleDisplayMode": { var tm = A(0); if (isEnum(tm)) self.titleMode = tm.name === "inline" ? "inline" : null; break; }
      case "gridCellColumns": cur.style.gridColumn = "span " + A(0); break;
      case "listStyle": { var lsn = A(0); if (isEnum(lsn) && lsn.name === "plain") cur.classList.add("sp-list-plain"); break; }
      case "aspectRatio": { var ar = A(0); if (typeof ar === "number") cur.style.aspectRatio = String(ar); if (cur.tagName === "IMG") cur.style.objectFit = isEnum(L("contentMode")) && L("contentMode").name === "fill" ? "cover" : "contain"; break; }
      case "scaledToFit": if (cur.tagName === "IMG") { cur.style.objectFit = "contain"; cur.style.width = "100%"; cur.style.height = "100%"; } break;
      case "scaledToFill": if (cur.tagName === "IMG") { cur.style.objectFit = "cover"; cur.style.width = "100%"; cur.style.height = "100%"; } break;
      default:
        if (!IGNORED_MODS[m.name]) self.warn("." + m.name + "() isn’t supported yet, so it was skipped", m.line);
    }
  }
  return cur;
};

/* ---------------- DOM morphing (keeps focus and scroll while state changes) ---------------- */
var HANDLERS = ["onclick", "oninput", "onchange", "onkeydown", "onpointerdown", "onpointermove", "onpointerup", "onpointercancel", "ondblclick", "ontoggle", "onscroll"];
function removeNode(n, ctx) {
  if (ctx && ctx.anim && n.nodeType === 1 && n.animate && !n.hasAttribute("data-mge")) {
    var fr = trFrames(n.__tr, false);
    if (fr) {
      n.__exiting = true; n.style.pointerEvents = "none";
      var an = n.animate([fr[1], fr[0]], { duration: ctx.anim.dur, easing: ctx.anim.ease, fill: "forwards" });
      an.onfinish = function () { n.remove(); };
      return;
    }
  }
  n.remove();
}
function liveKids(a) { return Array.prototype.filter.call(a.childNodes, function (x) { return !x.__exiting; }); }
function morph(a, b, ctx) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) {
    if (ctx && ctx.anim && a.parentNode) { a.parentNode.insertBefore(b, a); removeNode(a, ctx); }
    else a.replaceWith(b);
    if (ctx) ctx.inserted.push(b);
    return b;
  }
  if (a.nodeType === 3) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return a; }
  if (a.nodeType !== 1) return a;
  var i, attrs = a.attributes, keepOpen = a.tagName === "DETAILS" && !b.hasAttribute("data-ctl");
  for (i = attrs.length - 1; i >= 0; i--) { var an = attrs[i].name; if (keepOpen && an === "open") continue; if (!b.hasAttribute(an)) a.removeAttribute(an); }
  for (i = 0; i < b.attributes.length; i++) { var at = b.attributes[i]; if (keepOpen && at.name === "open") continue; if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value); }
  for (i = 0; i < HANDLERS.length; i++) a[HANDLERS[i]] = b[HANDLERS[i]];
  if (b.__tr !== undefined) a.__tr = b.__tr;
  if (b.__key !== undefined) a.__key = b.__key;
  morphChildren(a, b, ctx);
  var tag = a.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    if (a.type === "checkbox") a.checked = b.checked;
    else if (a.value !== b.value) a.value = b.value;
  }
  return a;
}
function morphChildren(a, b, ctx) {
  var oc = liveKids(a), nc = Array.prototype.slice.call(b.childNodes), i;
  var byKey = new Map(), used = new Set(), pairs = [];
  oc.forEach(function (o) { if (o.__key !== undefined && !byKey.has(o.__key)) byKey.set(o.__key, o); });
  for (i = 0; i < nc.length; i++) {
    var n = nc[i], o = null;
    if (n.__key !== undefined) { o = byKey.get(n.__key) || null; if (o && used.has(o)) o = null; }
    else { var cand = oc[i]; if (cand && cand.__key === undefined && !used.has(cand)) o = cand; }
    if (o) used.add(o);
    pairs.push([o, n]);
  }
  oc.forEach(function (o) { if (!used.has(o)) removeNode(o, ctx); });
  var prev = null;
  pairs.forEach(function (pr) {
    var node;
    if (pr[0]) node = morph(pr[0], pr[1], ctx);
    else { node = pr[1]; if (ctx) ctx.inserted.push(node); }
    var next = prev ? prev.nextSibling : a.firstChild;
    while (next && next.__exiting) next = next.nextSibling;
    if (next !== node) a.insertBefore(node, next);
    prev = node;
  });
}

/* ---------------- Styles ---------------- */
var CSS_INJECTED = false;
function buildCSS() {
  var dark = "--sp-fg:#fff;--sp-fg2:rgba(235,235,245,.6);--sp-card:#1c1c1e;--sp-fill:rgba(118,118,128,.24);--sp-sep:rgba(84,84,88,.6);--sp-accent:#0a84ff;--sp-seg-on:#636366;--sp-bg:#000;--sp-bg2:#1c1c1e;--sp-alertbg:rgba(44,44,46,.94);";
  var css = [
    ".sp-root,.sp-layer{--sp-fg:#000;--sp-fg2:rgba(60,60,67,.6);--sp-card:#fff;--sp-fill:rgba(118,118,128,.12);--sp-sep:rgba(60,60,67,.18);--sp-accent:#007aff;--sp-seg-on:#fff;--sp-bg:#f2f2f7;--sp-bg2:#f2f2f7;--sp-alertbg:rgba(242,242,242,.92);",
    "font-family:-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI\",system-ui,Roboto,\"Helvetica Neue\",Arial,sans-serif;font-size:17px;line-height:1.29;letter-spacing:-.01em;color:var(--sp-fg);-webkit-font-smoothing:antialiased}",
    ".sp-root{",
    "font-family:-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI\",system-ui,Roboto,\"Helvetica Neue\",Arial,sans-serif;font-size:17px;line-height:1.29;letter-spacing:-.01em;color:var(--sp-fg);",
    "display:flex;flex-direction:column;align-items:center;gap:16px;padding:20px 16px 32px;max-width:640px;margin:0 auto;box-sizing:border-box;-webkit-font-smoothing:antialiased;transition:opacity .2s,filter .2s}",
    "@media (prefers-color-scheme:dark){:root:not([data-theme=\"light\"]) .sp-root,:root:not([data-theme=\"light\"]) .sp-layer{" + dark + "}}",
    ":root[data-theme=\"dark\"] .sp-root,:root[data-theme=\"dark\"] .sp-layer{" + dark + "}",
    ".sp-root *,.sp-root *::before,.sp-root *::after{box-sizing:border-box}",
    ".sp-root.sp-stale{opacity:.45;filter:grayscale(.7)}",
    ".sp-navtitle{align-self:stretch;font-size:34px;font-weight:700;line-height:1.2;letter-spacing:.01em}",
    ".sp-v{display:flex;flex-direction:column;align-items:center;min-width:0}",
    ".sp-h{display:flex;flex-direction:row;align-items:center;min-width:0}",
    ".sp-z{display:grid;place-items:center;min-width:0}.sp-z>*{grid-area:1/1}",
    ".sp-group{display:contents}",
    ".sp-wrap,.sp-frame{display:flex;align-items:center;justify-content:center;min-width:0}",
    ".sp-text{white-space:pre-wrap;overflow-wrap:break-word;min-width:0}",
    ".sp-icon{display:inline-flex;align-items:center;justify-content:center;line-height:1;min-width:1em}",
    ".sp-icon svg{width:1.2em;height:1.2em;display:block;flex:none}",
    ".sp-img{max-width:100%;display:block}",
    ".sp-label{display:inline-flex;align-items:center;gap:8px}.sp-label .sp-icon{color:var(--sp-accent)}",
    ".sp-spacer{flex:1 1 0;min-width:0;min-height:0}",
    ".sp-divider{height:1px;background:var(--sp-sep);flex:none}.sp-divider-v{width:1px;height:auto;align-self:stretch}",
    ".sp-btn{appearance:none;-webkit-appearance:none;border:0;background:none;margin:0;padding:0;font:inherit;color:var(--sp-accent);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;text-align:center;border-radius:10px;-webkit-tap-highlight-color:transparent;transition:opacity .12s;touch-action:manipulation}",
    ".sp-btn:active{opacity:.4}.sp-btn:disabled{opacity:.3;cursor:default}",
    ".sp-btn.sp-destructive{color:#ff3b30}",
    ".sp-btn.sp-bordered{background:color-mix(in srgb,var(--sp-accent) 15%,transparent);padding:7px 14px;font-weight:500}",
    ".sp-btn.sp-prominent{background:var(--sp-accent);color:#fff;padding:7px 14px;font-weight:600}",
    ".sp-btn.sp-destructive.sp-prominent{background:#ff3b30;color:#fff}.sp-btn.sp-destructive.sp-bordered{background:rgba(255,59,48,.15)}",
    ".sp-btn.sp-large{padding:14px 22px;border-radius:14px}.sp-btn.sp-plain{color:inherit}",
    ".sp-btn:focus-visible,.sp-switch:focus-visible,.sp-seg button:focus-visible,.sp-stepper-ctl button:focus-visible{outline:2px solid var(--sp-accent);outline-offset:2px}",
    ".sp-field{font:inherit;font-size:17px;color:var(--sp-fg);background:var(--sp-card);border:1px solid var(--sp-sep);border-radius:10px;padding:9px 12px;width:100%;min-width:0;outline:none;-webkit-appearance:none;appearance:none}",
    ".sp-field:focus{border-color:var(--sp-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--sp-accent) 25%,transparent)}",
    ".sp-field::placeholder{color:var(--sp-fg2)}.sp-editor{min-height:110px;resize:vertical}",
    ".sp-select{cursor:pointer}",
    ".sp-toggle{display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;min-width:0}",
    ".sp-toggle-label{min-width:0}",
    ".sp-switch{-webkit-appearance:none;appearance:none;width:51px;height:31px;border-radius:999px;background:var(--sp-fill);position:relative;margin:0;flex:none;cursor:pointer;transition:background .2s;border:0}",
    ".sp-switch::before{content:\"\";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 3px 8px rgba(0,0,0,.15),0 1px 1px rgba(0,0,0,.16);transition:transform .2s}",
    ".sp-switch:checked{background:#34c759}.sp-switch:checked::before{transform:translateX(20px)}",
    ".sp-slider{accent-color:var(--sp-accent);margin:6px 0;min-width:60px}",
    ".sp-stepper{display:flex;align-items:center;gap:12px;min-width:0}",
    ".sp-stepper-ctl{display:inline-flex;background:var(--sp-fill);border-radius:9px;flex:none;margin-left:auto;overflow:hidden}",
    ".sp-stepper-ctl button{appearance:none;border:0;background:none;font:inherit;font-size:20px;width:46px;height:32px;color:var(--sp-fg);cursor:pointer;touch-action:manipulation}",
    ".sp-stepper-ctl button+button{border-left:1px solid var(--sp-sep)}.sp-stepper-ctl button:disabled{opacity:.3;cursor:default}",
    ".sp-seg{display:flex;background:var(--sp-fill);border-radius:9px;padding:2px;gap:2px;min-width:0}",
    ".sp-seg button{flex:1 1 0;appearance:none;border:0;background:none;font:inherit;font-size:14px;font-weight:500;padding:6px 8px;border-radius:7px;color:var(--sp-fg);cursor:pointer;white-space:nowrap;touch-action:manipulation}",
    ".sp-seg button.on{background:var(--sp-seg-on);box-shadow:0 3px 8px rgba(0,0,0,.12),0 3px 1px rgba(0,0,0,.04);font-weight:600}",
    ".sp-list{display:flex;flex-direction:column;gap:24px;min-width:0}",
    ".sp-card{background:var(--sp-card);border-radius:12px;overflow:hidden}",
    ".sp-row{display:flex;align-items:center;gap:8px;padding:11px 16px;min-height:44px;position:relative;text-align:left}",
    ".sp-row+.sp-row::before{content:\"\";position:absolute;top:0;left:16px;right:0;height:1px;background:var(--sp-sep)}",
    ".sp-section{display:flex;flex-direction:column;gap:6px;min-width:0}",
    ".sp-section-header{font-size:13px;color:var(--sp-fg2);padding:0 16px}",
    ".sp-section-footer{font-size:13px;color:var(--sp-fg2);padding:0 16px}",
    ".sp-scroll{overflow:auto;-webkit-overflow-scrolling:touch;max-width:100%}",
    ".sp-link{color:var(--sp-accent);text-decoration:none}.sp-link:hover{text-decoration:underline}",
    ".sp-progress{height:4px;border-radius:2px;background:var(--sp-fill);overflow:hidden;min-width:40px}",
    ".sp-progress-bar{height:100%;background:var(--sp-accent);border-radius:2px;transition:width .25s}",
    ".sp-spinner{width:20px;height:20px;border-radius:50%;border:2.5px solid var(--sp-fill);border-top-color:var(--sp-fg2);animation:sp-spin .8s linear infinite}",
    "@keyframes sp-spin{to{transform:rotate(360deg)}}",
    ".sp-shape{background:currentColor;min-width:20px;min-height:44px}.sp-circle{border-radius:50%;aspect-ratio:1;min-height:20px}",
    ".sp-frame>.sp-shape{min-height:0;min-width:0}",
    ".sp-tap{cursor:pointer}",
    ".sp-error{font:13px/1.4 ui-monospace,Menlo,monospace;background:#fdeced;color:#c4001a;padding:10px 12px;border-radius:8px;margin:8px}",
    ".sp-root.sp-flush{padding:0;gap:0;min-height:100vh}",
    ".sp-contained{position:relative;overflow:hidden}",
    ".sp-contained>.sp-root{height:100%;overflow:auto;max-width:none;margin:0;-webkit-overflow-scrolling:touch}",
    ".sp-contained>.sp-root.sp-flush{min-height:0}",
    ".sp-layer{position:fixed;inset:0;pointer-events:none;z-index:1000}",
    ".sp-contained>.sp-layer{position:absolute}",
    ".sp-ov{position:absolute;inset:0;pointer-events:auto}",
    ".sp-backdrop{position:absolute;inset:0;background:rgba(0,0,0,.38);animation:sp-fade .25s}",
    ".sp-sheet{position:absolute;left:0;right:0;bottom:0;max-height:94%;min-height:40%;background:var(--sp-bg2);border-radius:14px 14px 0 0;display:flex;flex-direction:column;overflow:hidden;animation:sp-up .38s cubic-bezier(.2,.9,.3,1);box-shadow:0 -8px 30px rgba(0,0,0,.18)}",
    ".sp-sheet.full{top:0;max-height:none;border-radius:0}",
    ".sp-sheet-grab{width:36px;height:5px;border-radius:3px;background:var(--sp-sep);margin:6px auto 0;flex:none}",
    ".sp-sheet-body{overflow:auto;flex:1;display:flex;flex-direction:column;align-items:center;gap:16px;padding:16px 16px 28px;min-height:0}",
    ".sp-sheet-body.sp-flush{padding:0;gap:0}",
    ".sp-alert{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:270px;max-width:calc(100% - 40px);background:var(--sp-alertbg);-webkit-backdrop-filter:blur(30px);backdrop-filter:blur(30px);border-radius:14px;overflow:hidden;text-align:center;animation:sp-pop .25s}",
    ".sp-alert-text{padding:19px 16px 17px;display:flex;flex-direction:column;gap:4px}.sp-alert-title{font-weight:600}.sp-alert-msg{font-size:13px}",
    ".sp-alert-btns{display:flex;border-top:1px solid var(--sp-sep)}.sp-alert-btns.col{flex-direction:column}",
    ".sp-alert-btns button{flex:1;padding:11px 8px;border:0;background:none;font:inherit;color:var(--sp-accent);cursor:pointer}",
    ".sp-alert-btns button+button{border-left:1px solid var(--sp-sep)}.sp-alert-btns.col button+button{border-left:0;border-top:1px solid var(--sp-sep)}",
    ".sp-alert-btns .cancel,.sp-dialog .bold,.sp-dialog .cancel{font-weight:600}.sp-alert-btns .destructive,.sp-dialog .destructive{color:#ff3b30}",
    ".sp-dialog{position:absolute;left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:8px;animation:sp-up .3s cubic-bezier(.2,.9,.3,1)}",
    ".sp-dialog-group{background:var(--sp-alertbg);-webkit-backdrop-filter:blur(30px);backdrop-filter:blur(30px);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}",
    ".sp-dialog-group button{padding:16px;border:0;border-top:1px solid var(--sp-sep);background:none;font:inherit;font-size:19px;color:var(--sp-accent);cursor:pointer}",
    ".sp-dialog-group>:first-child{border-top:0}.sp-dialog-title{padding:13px 16px;font-size:13px;color:var(--sp-fg2);text-align:center}.sp-dialog-title+button{border-top:1px solid var(--sp-sep)}",
    "@keyframes sp-up{from{transform:translateY(100%)}}@keyframes sp-fade{from{opacity:0}}@keyframes sp-pop{from{opacity:0;transform:translate(-50%,-50%) scale(1.12)}}",
    ".sp-nav{align-self:stretch;display:flex;flex-direction:column;min-width:0;flex:1}",
    ".sp-navbar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;min-height:44px;padding:0 8px;background:color-mix(in srgb,var(--sp-bg) 82%,transparent);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px)}",
    ".sp-navbar-empty{min-height:10px}",
    ".sp-nb-side{flex:1;display:flex;align-items:center;gap:14px;min-width:0}.sp-nb-right{justify-content:flex-end}",
    ".sp-nb-title{font-weight:600;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:60%}",
    ".sp-back{display:inline-flex;align-items:center;gap:2px;border:0;background:none;font:inherit;color:var(--sp-accent);cursor:pointer;padding:6px 2px;max-width:100%;white-space:nowrap;overflow:hidden}",
    ".sp-back-chev{font-size:30px;line-height:20px;margin-top:-4px;font-weight:300}",
    ".sp-large-title{font-size:34px;font-weight:700;line-height:1.2;letter-spacing:.01em;padding:0 16px 8px}",
    ".sp-screen{display:flex;flex-direction:column;align-items:center;gap:16px;padding:8px 16px 28px;flex:1;min-width:0}",
    ".sp-screen.sp-flush,.sp-tab-content.sp-flush{padding:0;gap:0}",
    ".sp-bottombar{position:sticky;bottom:0;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 16px;background:color-mix(in srgb,var(--sp-bg) 82%,transparent);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);border-top:1px solid var(--sp-sep)}",
    ".sp-toolbar-row{align-self:stretch;display:flex;align-items:center;gap:8px;min-height:36px}",
    ".sp-navlink{appearance:none;border:0;background:none;font:inherit;color:var(--sp-accent);cursor:pointer;padding:0;display:inline-flex;align-items:center;gap:8px;text-align:left;min-width:0}",
    ".sp-navlink-label{display:flex;align-items:center;gap:8px;flex:1;min-width:0}",
    ".sp-chev{display:none}.sp-row>.sp-navlink,.sp-swipe-main>.sp-navlink{flex:1;color:inherit}.sp-row>.sp-navlink .sp-chev,.sp-swipe-main>.sp-navlink .sp-chev{display:inline;font-size:22px;line-height:1;color:var(--sp-fg2);opacity:.6}",
    ".sp-tabs{align-self:stretch;display:flex;flex-direction:column;flex:1;min-width:0}",
    ".sp-tab-content{flex:1;display:flex;flex-direction:column;align-items:center;gap:16px;padding:20px 16px 24px;min-width:0}",
    ".sp-tabbar{position:sticky;bottom:0;display:flex;border-top:1px solid var(--sp-sep);background:color-mix(in srgb,var(--sp-card) 86%,transparent);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);padding:6px 0 calc(6px + env(safe-area-inset-bottom,0px));z-index:6}",
    ".sp-tabbar button{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;border:0;background:none;color:var(--sp-fg2);font:inherit;font-size:10px;font-weight:500;cursor:pointer;position:relative;letter-spacing:0}",
    ".sp-tabbar button.on{color:var(--sp-accent)}.sp-tabbar .sp-icon{font-size:20px}",
    ".sp-badge{position:absolute;top:-3px;left:calc(50% + 6px);background:#ff3b30;color:#fff;font-size:11px;min-width:18px;height:18px;border-radius:9px;display:flex;align-items:center;justify-content:center;padding:0 5px}",
    ".sp-pages{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;align-self:stretch}.sp-pages::-webkit-scrollbar{display:none}",
    ".sp-page{min-width:100%;scroll-snap-align:start;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px}",
    ".sp-dots{display:flex;gap:8px;justify-content:center;padding:6px}.sp-dots span{width:7px;height:7px;border-radius:50%;background:var(--sp-fill)}.sp-dots span.on{background:var(--sp-fg2)}",
    ".sp-grid{display:grid;justify-items:center;align-items:center;min-width:0}",
    ".sp-menu{position:relative;display:inline-block}.sp-menu>summary{list-style:none;cursor:pointer}.sp-menu>summary::-webkit-details-marker{display:none}",
    ".sp-menu-panel{position:fixed;z-index:2000;top:0;left:0;min-width:210px;background:var(--sp-alertbg);-webkit-backdrop-filter:blur(30px);backdrop-filter:blur(30px);border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.22);padding:4px 0;display:flex;flex-direction:column;align-items:stretch;animation:sp-fade .15s;text-align:left}",
    ".sp-menu-panel .sp-btn{justify-content:space-between;width:100%;padding:11px 16px;color:var(--sp-fg);border-radius:0;font-weight:400;background:none}.sp-menu-panel .sp-btn.sp-destructive{color:#ff3b30}.sp-menu-panel .sp-btn:hover{background:var(--sp-fill)}",
    ".sp-menu-panel .sp-divider{margin:4px 0}",
    ".sp-disclosure{min-width:0}.sp-disclosure>summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer}.sp-disclosure>summary::-webkit-details-marker{display:none}",
    ".sp-disclosure>summary::after{content:\"›\";font-size:22px;line-height:1;color:var(--sp-accent);transition:transform .2s}.sp-disclosure[open]>summary::after{transform:rotate(90deg)}",
    ".sp-groupbox{background:var(--sp-fill);border-radius:12px;padding:14px;display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0}.sp-groupbox-label{font-weight:600}",
    ".sp-labeled{display:flex;justify-content:space-between;align-items:center;gap:12px;min-width:0}.sp-labeled>.sp-val{color:var(--sp-fg2);text-align:right}",
    ".sp-date{font:inherit;color:var(--sp-fg);background:var(--sp-fill);border:0;border-radius:8px;padding:6px 10px;flex:none}",
    ".sp-colorwell{width:34px;height:34px;border:0;padding:0;background:none;border-radius:50%;cursor:pointer;flex:none}",
    ".sp-unavail{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;padding:40px 16px;color:var(--sp-fg2)}.sp-unavail-icon{font-size:52px}.sp-unavail-title{font-size:22px;font-weight:700;color:var(--sp-fg)}",
    ".sp-search{display:flex;flex-direction:column;align-items:stretch;gap:14px;min-width:0}.sp-search-field{background:var(--sp-fill);border-color:transparent}",
    ".sp-textjoin{white-space:pre-wrap}",
    ".sp-list-plain .sp-card{background:none;border-radius:0}",
    ".sp-swipe{padding:0;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}.sp-swipe::-webkit-scrollbar{display:none}",
    ".sp-swipe-main{min-width:100%;scroll-snap-align:start;display:flex;align-items:center;gap:8px;padding:11px 16px;min-height:44px}",
    ".sp-swipe-actions{display:flex;scroll-snap-align:end}",
    ".sp-swipe-btn,.sp-swipe-actions .sp-btn{border-radius:0;padding:0 18px;color:#fff;background:var(--sp-accent);font-weight:500;min-width:74px}.sp-swipe-actions .sp-destructive{background:#ff3b30;color:#fff}",
    "@media (hover:hover){.sp-swipe{overflow:hidden;position:relative}.sp-swipe-actions{position:absolute;right:0;top:0;bottom:0;opacity:0;transition:opacity .15s}.sp-swipe:hover .sp-swipe-actions{opacity:1}}",
    ".sp-drag{cursor:grab;user-select:none;-webkit-user-select:none}",
    ".sp-animating *,.sp-anim,.sp-anim *{transition-property:transform,opacity,background-color,color,width,height,max-width,min-height,padding,margin,border-radius,box-shadow,filter,gap,font-size,border-color,flex-grow;transition-duration:var(--sp-dur,.35s);transition-timing-function:var(--sp-ease,ease);transition-delay:var(--sp-delay,0s)}",
    "@media (prefers-reduced-motion:reduce){.sp-root *,.sp-layer *{transition:none!important;animation:none!important}}"
  ].join("\n");
  return css;
}
function injectCSS() {
  if (CSS_INJECTED || typeof document === "undefined") return;
  CSS_INJECTED = true;
  document.addEventListener("pointerdown", function (e) {
    Array.prototype.forEach.call(document.querySelectorAll("details.sp-menu[open]"), function (d) { if (!d.contains(e.target)) d.open = false; });
  }, true);
  document.addEventListener("scroll", function (e) {
    Array.prototype.forEach.call(document.querySelectorAll("details.sp-menu[open]"), function (d) { if (!d.contains(e.target)) d.open = false; });
  }, true);
  if (document.querySelector("style[data-sprig],link[data-sprig]")) return;
  var st = document.createElement("style"); st.setAttribute("data-sprig", ""); st.textContent = buildCSS();
  (document.head || document.documentElement).appendChild(st);
}

/* ---------------- Public API ---------------- */
function autoMount() {
  var scripts = document.querySelectorAll('script[type="text/sprig"]');
  Array.prototype.forEach.call(scripts, function (s) {
    if (s.__sprig) return; s.__sprig = true;
    var host = document.createElement("div");
    s.parentNode.insertBefore(host, s.nextSibling);
    var src = s.textContent.replace(/<\\\/script/gi, "</scr" + "ipt");
    new App(host).update(src);
  });
}
global.Sprig = {
  version: "0.2",
  mount: function (element, src, opts) {
    var app = new App(element, opts);
    if (src && typeof src === "object") app.updateProgram(src); else if (src) app.update(src);
    return app;
  },
  css: buildCSS,
  parse: function (src) { return new Parser(src).program(); },
  registerIcons: function (data) { ["l", "p"].forEach(function (k) { if (data && data[k]) for (var n in data[k]) ICONS[k][n] = data[k][n]; }); },
  iconKeysFor: iconKeysFor,
  iconSVG: function (ref) { return iconSVG(ref); },
  sfNames: function () { return Object.keys(SF_MAP); },
  resolveSF: resolveSF
};
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", autoMount);
  else autoMount();
}
})(typeof window !== "undefined" ? window : this);
