/**
 * Splash Cover: a Pengu Loader plugin for the League of Legends client.
 *
 * Replaces champion splash art with a black box showing the champion's name.
 * Champion icons and the small skin-picker boxes stay visible. Nothing is placed
 * on top of the page, so clicking (picking, runes, skins) works as normal.
 *
 * Edit CONFIG and COVER_LIST below, then restart the client.
 * In DevTools (Ctrl+Shift+I), splashCover.report() lists every piece of art the
 * plugin found, its size, and whether it was covered.
 */

// ------------------------------------------------------------------ settings

const CONFIG = {
  // 'list' covers only the champions in COVER_LIST. 'all' covers every champion.
  mode: 'list',

  // In champ select only: art smaller than this on its longest side (in pixels)
  // stays visible, which keeps the skin-picker boxes uncovered. Everywhere else
  // (collection, store, profile...) skin art is covered whatever its size.
  // If a skin box in champ select is covered, raise it; if a splash there is
  // left visible, lower it.
  champSelectMinSize: 250,

  // Also cover images loaded from Riot's web servers: home page, event and store
  // banners and store bundle pictures. They can't be matched to a champion, so
  // they are covered in both modes, as a plain black box.
  coverPromoImages: true,
  // ...but only when at least this big, so small web icons are left alone.
  promoMinSize: 100,

  // Print each change to the DevTools console.
  debug: false,
};

// Adult humanoid female champions. Matching ignores case, spaces and punctuation.
// Left out on purpose (children, yordles, animals, monsters): Annie, Lulu, Poppy,
// Tristana, Vex, Yuumi, Zoe, Anivia, Kindred, Rek'Sai. Add any name to cover it.
const COVER_LIST = [
  'Ahri', 'Akali', 'Ambessa', 'Ashe', 'Aurora', "Bel'Veth", 'Briar', 'Caitlyn', 'Camille',
  'Cassiopeia', 'Diana', 'Elise', 'Evelynn', 'Fiora', 'Gwen', 'Illaoi', 'Irelia', 'Janna',
  'Jinx', "Kai'Sa", 'Kalista', 'Karma', 'Katarina', 'Kayle', 'LeBlanc', 'Leona', 'Lillia',
  'Lissandra', 'Lux', 'Mel', 'Miss Fortune', 'Morgana', 'Nami', 'Neeko', 'Nidalee', 'Nilah',
  'Orianna', 'Qiyana', 'Quinn', 'Rell', 'Renata Glasc', 'Riven', 'Samira', 'Sejuani', 'Senna',
  'Seraphine', 'Shyvana', 'Sivir', 'Sona', 'Soraka', 'Syndra', 'Taliyah', 'Vayne', 'Vi',
  'Xayah', 'Yunara', 'Zeri', 'Zyra',
];

// ------------------------------------------------------------------ champion data

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const COVER_SET = new Set(COVER_LIST.map(norm));

const champsById = new Map();
const champsByKey = new Map(); // normalized alias or name -> champion
let champsLoaded = false;

async function loadChampions() {
  // The client UI can start before its local API is ready, so keep trying.
  for (let attempt = 0; attempt < 90; attempt++) {
    try {
      const res = await fetch('/lol-game-data/assets/v1/champion-summary.json');
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.length > 50) {
          for (const c of list) {
            if (!c || c.id < 0) continue;
            const champ = { id: c.id, name: c.name, alias: c.alias };
            champsById.set(c.id, champ);
            champsByKey.set(norm(c.alias), champ);
            champsByKey.set(norm(c.name), champ);
          }
          champsLoaded = true;
          return;
        }
      }
    } catch (_) {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.warn('[splash-cover] Could not load the champion list. All splash art stays covered, without names.');
}

// ------------------------------------------------------------------ recognising art

// Never touched: champion icons, chromas, HUD portraits, profile and summoner icons.
const SKIP_RE = /champion-icons|chroma|\/hud\/|profile-icons|summoner-icons/i;
// Client art: /lol-game-data/assets/v1/champion-splashes/[uncentered/]<championId>/<skinId>.jpg
const LCU_ART_RE = /\/v1\/champion-(?:splashes|tiles|loadscreens?)\/(?:uncentered\/|centered\/)?(\d+)\//i;
// Game files: .../ASSETS/Characters/<Champion>/Skins/<Skin>/...
const ASSET_ART_RE = /\/characters\/([^/]+)\/skins\//i;
// Riot's public image service: /img/champion/splash/<Champion>_<n>.jpg
const DDRAGON_ART_RE = /\/img\/champion\/(?:splash|loading|tiles|centered)\/([a-z]+)_\d+/i;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Returns { kind: 'champ', champ } or { kind: 'promo' } for skin/promo art, otherwise null. */
function classify(url) {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return null;
  let u;
  try {
    u = new URL(url, location.href);
  } catch (_) {
    return null;
  }
  let path = u.pathname;
  try {
    path = decodeURIComponent(path);
  } catch (_) {
    // keep the raw path
  }
  if (SKIP_RE.test(path)) return null;
  let m = LCU_ART_RE.exec(path);
  if (m) return { kind: 'champ', champ: champsById.get(Number(m[1])) || null };
  m = ASSET_ART_RE.exec(path) || DDRAGON_ART_RE.exec(path);
  if (m) return { kind: 'champ', champ: champsByKey.get(norm(m[1])) || null };
  if ((u.protocol === 'https:' || u.protocol === 'http:') && u.origin !== location.origin && !LOCAL_HOSTS.has(u.hostname)) {
    return { kind: 'promo' };
  }
  return null;
}

function wants(target) {
  if (target.kind === 'promo') return CONFIG.coverPromoImages;
  if (CONFIG.mode === 'all' || !champsLoaded) return true; // until the list loads, cover everything
  const c = target.champ;
  return !!c && (COVER_SET.has(norm(c.name)) || COVER_SET.has(norm(c.alias)));
}

const URL_IN_CSS_RE = /url\(\s*(['"]?)(.*?)\1\s*\)/g;
function artUrlFromCss(value) {
  if (!value || value === 'none') return null;
  for (const m of value.matchAll(URL_IN_CSS_RE)) {
    if (classify(m[2])) return m[2];
  }
  return null;
}

// ------------------------------------------------------------------ the cover

const MARK = 'sc-label';
const labelCache = new Map();

/** A CSS image: an SVG with the name in the middle; the box itself is painted black. */
function labelImage(text) {
  let css = labelCache.get(text);
  if (css) return css;
  const safe = text.toUpperCase().replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" id="${MARK}" viewBox="0 0 640 640">` +
    (safe
      ? `<text x="320" y="320" fill="#d8cfb4" font-family="Arial, sans-serif" font-size="52" ` +
        `font-weight="700" letter-spacing="4" text-anchor="middle" dominant-baseline="middle">${safe}</text>`
      : '') +
    `</svg>`;
  css = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  labelCache.set(text, css);
  return css;
}

const bgProps = (label) => ({
  'background-image': label,
  'background-color': '#000',
  'background-size': 'contain',
  'background-position': 'center',
  'background-repeat': 'no-repeat',
});
// For <img> and <video>: move the picture out of the element's box (it is clipped
// away) so the element's own background, the black label, shows instead.
const MEDIA_PROPS = { 'object-fit': 'none', 'object-position': '-100000px -100000px' };

const PSEUDO_CSS = `
.sc-cover-before::before, .sc-cover-after::after {
  background-image: var(--sc-label) !important;
  background-color: #000 !important;
  background-size: contain !important;
  background-position: center !important;
  background-repeat: no-repeat !important;
}`;
const sheetRoots = new WeakSet();
function addPseudoSheet(root) {
  if (sheetRoots.has(root)) return;
  sheetRoots.add(root);
  try {
    const doc = root.ownerDocument || root;
    const sheet = new doc.defaultView.CSSStyleSheet();
    sheet.replaceSync(PSEUDO_CSS);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  } catch (e) {
    log('could not add stylesheet', e);
  }
}

// element -> { url, via, label, saved }. via is 'media', 'bg', 'before' or 'after'.
const states = new WeakMap();

function cover(el, via, label) {
  const props = via === 'media' ? { ...MEDIA_PROPS, ...bgProps(label) } : via === 'bg' ? bgProps(label) : { '--sc-label': label };
  const saved = [];
  for (const [p, v] of Object.entries(props)) {
    saved.push([p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]);
    el.style.setProperty(p, v, 'important');
  }
  if (via === 'before' || via === 'after') {
    addPseudoSheet(el.getRootNode());
    el.classList.add('sc-cover-' + via);
  }
  return saved;
}

function uncover(el, st) {
  for (const [p, v, prio] of st.saved) {
    if (v) el.style.setProperty(p, v, prio);
    else el.style.removeProperty(p);
  }
  if (st.via === 'before' || st.via === 'after') el.classList.remove('sc-cover-' + st.via);
}

/** False if the client rewrote the element's style or class and wiped the cover. */
function stillApplied(el, st) {
  if (st.via === 'before' || st.via === 'after') return el.classList.contains('sc-cover-' + st.via);
  return el.style.getPropertyValue('background-image').includes(MARK);
}

function longestSide(el) {
  const r = el.getBoundingClientRect();
  return Math.max(r.width, r.height);
}

const CHAMP_SELECT_RE = /champ-?select(?!ed)|champion-select(?!ed|ion)/i;
/** True if the element sits inside the champ select screen (looks through shadow roots too). */
function inChampSelect(el) {
  for (let n = el; n; n = n.parentNode || n.host) {
    if (n.nodeType !== 1) continue;
    if (CHAMP_SELECT_RE.test(n.id) || CHAMP_SELECT_RE.test(n.tagName)) return true;
    if (typeof n.className === 'string' && CHAMP_SELECT_RE.test(n.className)) return true;
  }
  return false;
}

/** Below this size (longest side, px) the art is left visible. 0 = any size. */
function minSizeFor(el, target) {
  if (target.kind === 'promo') return CONFIG.promoMinSize;
  return inChampSelect(el) ? CONFIG.champSelectMinSize : 0;
}

// ::before / ::after art is rare, and checking for it on every element is slow,
// so only elements whose class name suggests artwork are checked.
const PSEUDO_HINT_RE = /splash|backdrop|background|skin|champion|art|banner|portrait|loadscreen/i;

/** Finds skin art shown by this element: { via, url } or null. */
function findArt(el, st) {
  const tag = el.tagName;
  // el.src changes the moment the address does; currentSrc only once the new picture loads.
  if (tag === 'IMG') return { via: 'media', url: el.src || el.currentSrc };
  if (tag === 'VIDEO') {
    const source = el.querySelector('source');
    return { via: 'media', url: el.src || (source && source.src) || el.currentSrc };
  }
  const view = el.ownerDocument.defaultView;
  if (!view) return null;
  if (st) return { via: st.via, url: st.url }; // already covered: the real URL is hidden behind ours

  const bg = view.getComputedStyle(el).backgroundImage;
  if (bg && bg !== 'none' && !bg.includes(MARK)) {
    const url = artUrlFromCss(bg);
    if (url) return { via: 'bg', url };
  }
  // Art drawn in ::before / ::after.
  if (typeof el.className === 'string' && PSEUDO_HINT_RE.test(el.className)) {
    for (const p of ['before', 'after']) {
      const pbg = view.getComputedStyle(el, '::' + p).backgroundImage;
      if (pbg && pbg !== 'none' && !pbg.includes(MARK)) {
        const url = artUrlFromCss(pbg);
        if (url) return { via: p, url };
      }
    }
  }
  return null;
}

function update(el) {
  let st = states.get(el);
  if (st && !stillApplied(el, st)) {
    states.delete(el); // the client replaced its styles; start fresh from what it shows now
    st = undefined;
  }
  const art = findArt(el, st);
  const target = art && art.url ? classify(art.url) : null;

  let label = null;
  if (target && wants(target)) {
    const min = minSizeFor(el, target);
    // size 0 = not on screen yet: cover now so it can't flash when it appears.
    const size = min > 0 ? longestSide(el) : 0;
    if (size === 0 || size >= min) {
      label = labelImage(target.kind === 'champ' && target.champ ? target.champ.name : '');
    }
  }

  if (st) {
    if (label && st.url === art.url && st.label === label) return; // nothing changed
    uncover(el, st);
    states.delete(el);
    if (!label) log('uncovered', art && art.url, el);
  }
  if (label) {
    states.set(el, { url: art.url, via: art.via, label, saved: cover(el, art.via, label) });
    log('covered', art.url, el);
  }
}

function safeUpdate(el) {
  try {
    if (el.tagName === 'SOURCE' && el.parentElement && el.parentElement.tagName === 'VIDEO') el = el.parentElement;
    update(el);
  } catch (e) {
    log('error', e, el);
  }
}

// ------------------------------------------------------------------ finding elements

// Shadow roots, including closed ones, captured as the client creates them.
const shadowRoots = new WeakMap();
const watched = new WeakSet();

/** Calls fn on every element under root, going into shadow roots and same-origin iframes. */
function walk(root, fn) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    const doc = node.ownerDocument || node;
    const walker = doc.createTreeWalker(node, 1 /* elements */);
    for (let el = node.nodeType === 1 ? node : walker.nextNode(); el; el = walker.nextNode()) {
      fn(el);
      const sr = el.shadowRoot || shadowRoots.get(el);
      if (sr) {
        watchRoot(sr);
        stack.push(sr);
      }
      if (el.tagName === 'IFRAME') {
        try {
          const d = el.contentDocument;
          if (d && d.documentElement) {
            watchRoot(d);
            stack.push(d.documentElement);
          }
        } catch (_) {
          // cross-origin frame: out of reach
        }
      }
    }
  }
}

const processTree = (root) => walk(root, safeUpdate);

// Mutation callbacks run before the browser paints, so new art is covered before it shows.
function onMutations(records) {
  const deep = new Set();
  const shallow = new Set();
  for (const r of records) {
    if (r.type === 'childList') {
      for (const n of r.addedNodes) if (n.nodeType === 1) deep.add(n);
    } else if (r.attributeName === 'class') {
      // A class change can restyle everything inside. Big containers are left to the
      // periodic scan, so a class flip on a whole screen doesn't stall the client.
      if (r.target.getElementsByTagName('*').length <= 400) deep.add(r.target);
      else shallow.add(r.target);
    } else {
      shallow.add(r.target);
    }
  }
  for (const n of deep) if (n.isConnected) processTree(n);
  for (const n of shallow) if (!deep.has(n) && n.isConnected) safeUpdate(n);
}

function watchRoot(root) {
  if (watched.has(root)) return;
  watched.add(root);
  new MutationObserver(onMutations).observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['src', 'srcset', 'style', 'class'],
  });
}

function rescan() {
  if (document.documentElement) processTree(document.documentElement);
}

function log(...args) {
  if (CONFIG.debug) console.log('[splash-cover]', ...args);
}

/** DevTools helper: a table of every piece of skin art on screen and what happened to it. */
function report() {
  const rows = [];
  walk(document.documentElement, (el) => {
    const st = states.get(el);
    const art = findArt(el, st);
    const target = art && art.url ? classify(art.url) : null;
    if (!target) return;
    const r = el.getBoundingClientRect();
    rows.push({
      covered: !!st,
      champion: target.champ ? target.champ.name : target.kind,
      size: `${Math.round(r.width)} x ${Math.round(r.height)}`,
      url: art.url.slice(0, 140),
      element: el,
    });
  });
  console.table(rows);
  return rows;
}

/**
 * DevTools helper for finding art the plugin misses. Run in the Console:
 *   copy(splashCover.diagnose())
 * and paste the result. Lists every image on screen (60px or bigger), how it is drawn,
 * where it sits in the page, and what the plugin decided about it.
 */
function diagnose() {
  const shortUrl = (url) => {
    try {
      const u = new URL(url, location.href);
      return (u.origin === location.origin || LOCAL_HOSTS.has(u.hostname) ? '' : u.host) + u.pathname;
    } catch (_) {
      return String(url).slice(0, 160);
    }
  };
  const where = (el) => {
    const parts = [];
    for (let n = el; n && parts.length < 7; n = n.parentNode || n.host) {
      if (n.nodeType !== 1) continue;
      const cls = typeof n.className === 'string' ? n.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
      parts.push(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (cls ? '.' + cls : ''));
    }
    return parts.reverse().join(' > ');
  };
  const items = [];
  const frames = [];
  walk(document.documentElement, (el) => {
    const r = el.getBoundingClientRect();
    if (el.tagName === 'IFRAME') {
      let reachable = false;
      try {
        reachable = !!el.contentDocument;
      } catch (_) {
        // cross-origin
      }
      frames.push({ src: shortUrl(el.src), size: `${Math.round(r.width)}x${Math.round(r.height)}`, reachable, where: where(el) });
    }
    if (Math.max(r.width, r.height) < 60) return;
    const st = states.get(el);
    let url = st ? st.url : null;
    let via = st ? st.via : null;
    if (!url && (el.tagName === 'IMG' || el.tagName === 'VIDEO')) {
      url = el.currentSrc || el.src;
      via = el.tagName.toLowerCase();
    }
    if (!url) {
      const view = el.ownerDocument.defaultView;
      for (const [p, pseudo] of [['bg', null], ['before', '::before'], ['after', '::after']]) {
        const bg = view.getComputedStyle(el, pseudo).backgroundImage;
        const m = bg && bg !== 'none' ? /url\(\s*(['"]?)(.*?)\1\s*\)/.exec(bg) : null;
        if (m) {
          url = m[2];
          via = p;
          break;
        }
      }
    }
    if (!url || url.startsWith('data:')) return;
    const t = classify(url);
    items.push({
      url: shortUrl(url),
      size: `${Math.round(r.width)}x${Math.round(r.height)}`,
      via,
      art: t ? (t.champ ? t.champ.name : t.kind) : 'no',
      covered: !!st,
      where: where(el),
    });
  });
  return JSON.stringify({ plugin: 'splash-cover', champsLoaded, champSelectMinSize: CONFIG.champSelectMinSize, view: `${innerWidth}x${innerHeight}`, frames, items: items.slice(0, 250) }, null, 1);
}

// ------------------------------------------------------------------ Pengu entry points

export function init() {
  // Record every shadow root the client creates, so closed ones can be reached too.
  const original = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (...args) {
    const root = original.apply(this, args);
    shadowRoots.set(this, root);
    queueMicrotask(() => {
      watchRoot(root);
      if (this.isConnected) processTree(root);
    });
    return root;
  };
}

export function load() {
  watchRoot(document);
  rescan();
  // Safety net for art that changes size or appears without a DOM change.
  setInterval(rescan, 4000);
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(rescan, 100);
  });
  loadChampions().then(rescan);
  window.splashCover = { config: CONFIG, rescan, report, diagnose };
}
