"use strict";
// Checks on the files themselves: the page loads nothing from another host, has no inline code,
// ships every file it loads, and ships each font with its licence.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const REMOTE = /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const FONT_HOSTS = ["fonts." + "googleapis", "fonts." + "gstatic"];

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, out);
    else out.push(path.relative(ROOT, full));
  }
  return out;
}

const files = () => walk(ROOT, []);
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const remote = (value) => REMOTE.test(value) && !/^\s*data:/i.test(value);

function cssUrls(css) {
  const urls = [];
  const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
  let match;
  while ((match = pattern.exec(css))) urls.push(match[2]);
  return urls;
}

function resourceAttributes(html) {
  const found = [];
  const tags = /<(script|link|img|iframe|source|video|audio|embed|object|input|track)\b[^>]*>/gi;
  let tag;
  while ((tag = tags.exec(html))) {
    const attributes = /\s(src|href|srcset|data|poster)\s*=\s*(["'])(.*?)\2/gi;
    let attribute;
    while ((attribute = attributes.exec(tag[0]))) found.push(tag[1].toLowerCase() + " " + attribute[1] + "=" + attribute[3]);
  }
  return found;
}

test("no file of the repository loads a script, a stylesheet, a font or an image from another host", () => {
  const offenders = [];
  for (const file of files()) {
    if (/\.(woff2?|ttf|otf|png|jpe?g|gif|webp|ico)$/i.test(file)) continue;
    const text = read(file);
    for (const host of FONT_HOSTS) if (text.includes(host)) offenders.push(file + ": names " + host);
    if (/\.html?$/i.test(file)) {
      for (const found of resourceAttributes(text)) {
        const value = found.slice(found.indexOf("=") + 1);
        if (remote(value)) offenders.push(file + ": " + found);
      }
      const styles = (text.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join("\n") + (text.match(/\sstyle\s*=\s*"[^"]*"/gi) || []).join("\n");
      for (const url of cssUrls(styles)) if (remote(url)) offenders.push(file + ": url(" + url + ")");
      if (/@import/i.test(styles)) offenders.push(file + ": @import");
    }
    if (/\.css$/i.test(file)) {
      for (const url of cssUrls(text)) if (remote(url)) offenders.push(file + ": url(" + url + ")");
      if (/@import/i.test(text)) offenders.push(file + ": @import");
    }
    if (/\.js$/i.test(file) && !file.startsWith("tests" + path.sep)) {
      if (/https?:\/\//i.test(text)) offenders.push(file + ": a URL in the code (hosts come from contracts.json)");
      if (/\bimport\s*\(|importScripts|new\s+Image\b|new\s+Worker\b|\.src\s*=/.test(text)) offenders.push(file + ": loads code or an image");
      if (/createElement\(\s*["'](script|link|img|iframe|style)["']/i.test(text)) offenders.push(file + ": creates a loading element");
    }
    if (/\.md$/i.test(file)) {
      if (/!\[[^\]]*\]\(\s*(?:https?:)?\/\//i.test(text)) offenders.push(file + ": a remote image");
      for (const found of resourceAttributes(text)) {
        const value = found.slice(found.indexOf("=") + 1);
        if (remote(value)) offenders.push(file + ": " + found);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("the page has no inline event handler and no inline script", () => {
  const html = read("index.html");
  assert.deepEqual(html.match(/<[^>]*\son[a-z]+\s*=/gi) || [], []);
  const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];
  assert.ok(scripts.length > 0, "the page loads its scripts");
  for (const script of scripts) {
    assert.match(script, /\ssrc="[^"]+"/, "a script is loaded from a file: " + script.slice(0, 80));
    assert.match(script, /^<script\b[^>]*><\/script>$/, "a script tag has no body: " + script.slice(0, 80));
  }
});

test("every file the page and its stylesheets load is in the repository", () => {
  const html = read("index.html");
  const missing = [];
  const loaded = resourceAttributes(html)
    .filter((found) => /^(script src|link href|img src)=/.test(found))
    .map((found) => found.slice(found.indexOf("=") + 1));
  assert.ok(loaded.length > 0, "the page loads files");
  for (const file of loaded) {
    if (remote(file)) continue;
    if (!fs.existsSync(path.join(ROOT, file))) missing.push("index.html: " + file);
  }
  for (const css of files().filter((file) => file.endsWith(".css"))) {
    for (const url of cssUrls(read(css))) {
      if (remote(url) || url.startsWith("#")) continue;
      if (!fs.existsSync(path.join(ROOT, path.dirname(css), url))) missing.push(css + ": " + url);
    }
  }
  assert.deepEqual(missing, []);
});

test("each font is shipped with its licence", () => {
  const fonts = files().filter((file) => /\.woff2?$/i.test(file));
  assert.ok(fonts.length > 0, "the page ships its fonts");
  for (const font of fonts) {
    const licence = path.join(ROOT, path.dirname(font), "OFL.txt");
    assert.ok(fs.existsSync(licence), font + " has OFL.txt beside it");
    assert.match(fs.readFileSync(licence, "utf8"), /SIL Open Font License, Version 1\.1/);
  }
});

test("package.json holds the test script and nothing else", () => {
  const manifest = JSON.parse(read("package.json"));
  assert.deepEqual(manifest, { scripts: { test: "node --test" } });
});
