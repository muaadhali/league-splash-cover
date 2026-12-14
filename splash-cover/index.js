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
  // A web image is covered if the text around it (e.g. a store card's item name)
  // names a champion on your list and it is at least promoMinSize big. If it names
  // no champion at all, it is covered only when at least promoBannerSize big
  // (banners), so chests, keys and small logos stay visible.
  promoMinSize: 100,
  promoBannerSize: 300,

  // Show the skin's name (e.g. "Arcade Ahri") instead of only the champion's name.
  showSkinNames: true,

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

const isListed = (c) => !!c && (COVER_SET.has(norm(c.name)) || COVER_SET.has(norm(c.alias)));

// Every skin's name and the image files it uses, from the client's own skin list.
const skinsById = new Map(); // skin id -> { name, champId }
const skinsByPath = new Map(); // lower-case image path -> { name, champId }
const SKIN_PATH_KEYS = ['splashPath', 'uncenteredSplashPath', 'tilePath', 'loadScreenPath', 'loadScreenVintagePath',
  'splashVideoPath', 'collectionSplashVideoPath', 'collectionCardHoverVideoPath'];

function addSkin(s, champId) {
  if (!s || !s.id || !s.name) return;
  const skin = { name: s.name, champId };
  skinsById.set(Number(s.id), skin);
  for (const k of SKIN_PATH_KEYS) {
    if (typeof s[k] === 'string' && s[k]) skinsByPath.set(s[k].toLowerCase(), skin);
  }
}

async function loadSkins() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const res = await fetch('/lol-game-data/assets/v1/skins.json');
      if (res.ok) {
        const data = await res.json();
        for (const s of Object.values(data || {})) {
          const champId = Math.floor(Number(s && s.id) / 1000);
          addSkin(s, champId);
          const tiers = s && s.questSkinInfo && s.questSkinInfo.tiers;
          if (Array.isArray(tiers)) for (const t of tiers) addSkin(t, champId);
        }
        return;
      }
    } catch (_) {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// Finds champion names in text, e.g. a store card's "Arcade Ahri" or "Yorick Bundle".
let champNameRe = null;
function buildChampNameRe() {
  const names = [...new Set([...champsById.values()].map((c) => c.name).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!names.length) return;
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  champNameRe = new RegExp(`(?:^|[^\\p{L}])(${escaped.join('|')})(?![\\p{L}])`, 'giu');
}

// ------------------------------------------------------------------ recognising art

// Never touched: champion icons, chromas, HUD portraits, profile and summoner icons.
const SKIP_RE = /champion-icons|chroma|\/hud\/|profile-icons|summoner-icons/i;
// Client art: /lol-game-data/assets/v1/champion-splashes/[uncentered/]<championId>/<skinId>.jpg
const LCU_ART_RE = /\/v1\/champion-(?:splashes|tiles|loadscreens?)\/(?:uncentered\/|centered\/)?(\d+)\/(\d+)?/i;
// Game files: .../ASSETS/Characters/<Champion>/Skins/<Base|SkinNN>/...
const ASSET_ART_RE = /\/characters\/([^/]+)\/skins\/(base|skin(\d+))?/i;
// Riot's public image service: /img/champion/splash/<Champion>_<n>.jpg
const DDRAGON_ART_RE = /\/img\/champion\/(?:splash|loading|tiles|centered)\/([a-z]+)_\d+/i;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function champFromFolder(folder) {
  // Some special-mode skins live in folders like "Jade_Kayle".
  return champsByKey.get(norm(folder)) || champsByKey.get(norm(folder.replace(/^[a-z]+_/i, ''))) || null;
}

function champArt(champ, skin) {
  if (skin && !champ) champ = champsById.get(skin.champId) || null;
  return { kind: 'champ', champ, skin: skin ? skin.name : null };
}

/** Returns { kind: 'champ', champ, skin } or { kind: 'promo' } for skin/promo art, otherwise null. */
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
  const skin = skinsByPath.get(path.toLowerCase());
  if (skin) return champArt(null, skin);
  let m = LCU_ART_RE.exec(path);
  if (m) return champArt(champsById.get(Number(m[1])) || null, m[2] ? skinsById.get(Number(m[2])) : null);
  m = ASSET_ART_RE.exec(path);
  if (m) {
    const champ = champFromFolder(m[1]);
    const skinNum = m[2] ? (m[2].toLowerCase() === 'base' ? 0 : Number(m[3])) : null;
    return champArt(champ, champ && skinNum !== null ? skinsById.get(champ.id * 1000 + skinNum) : null);
  }
  m = DDRAGON_ART_RE.exec(path);
  if (m) return champArt(champsByKey.get(norm(m[1])) || null, null);
  if ((u.protocol === 'https:' || u.protocol === 'http:') && u.origin !== location.origin && !LOCAL_HOSTS.has(u.hostname)) {
    return { kind: 'promo' };
  }
  return null;
}

/** For champion art: should this champion be covered? */
function wants(target) {
  if (CONFIG.mode === 'all' || !champsLoaded) return true; // until the list loads, cover everything
  return isListed(target.champ);
}

function labelText(target) {
  if (CONFIG.showSkinNames && target.skin) return target.skin;
  return target.champ ? target.champ.name : '';
}

/** The text of the nearest surrounding box that has some, e.g. a store card's item name. */
function nearbyText(el) {
  let n = el;
  for (let i = 0; i < 6 && n; i++) {
    n = n.parentNode || n.host;
    if (!n || n.nodeType !== 1) continue;
    const t = (n.textContent || '').trim();
    if (t.length > 400) return null; // reached a whole section, not one card
    if (t) return t;
  }
  return null;
}

/**
 * Web images (store and home page) have no champion in their address, so read the
 * text around them. Returns { text, min } to cover, or null to leave it alone.
 */
/** Ids of surrounding boxes, e.g. "26-23-ac-mv-sona" on a home page event. */
function ancestorIds(el) {
  const ids = [];
  let n = el;
  for (let i = 0; i < 10 && n; i++) {
    if (n.nodeType === 1 && n.id && !/^ember\d+$/.test(n.id)) ids.push(n.id.replace(/[-_]/g, ' '));
    n = n.parentNode || n.host;
  }
  return ids.join(' ');
}

function resolvePromo(el) {
  if (!CONFIG.coverPromoImages) return null;
  const text = [nearbyText(el), ancestorIds(el)].filter(Boolean).join(' ');
  if (text && champNameRe) {
    champNameRe.lastIndex = 0;
    const found = [];
    let m;
    while ((m = champNameRe.exec(text))) {
      const c = champsByKey.get(norm(m[1]));
      if (c) found.push(c);
    }
    if (found.length) {
      const hit = CONFIG.mode === 'all' ? found[0] : found.find(isListed);
      return hit ? { text: hit.name, min: CONFIG.promoMinSize } : null; // only other champions named
    }
  }
  // No champion named: cover only big pictures like banners, not chests, keys, etc.
  return { text: '', min: CONFIG.promoBannerSize };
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

// Label canvases for tall cards, square tiles and wide splashes, so text stays readable.
const SHAPES = {
  tall: { w: 400, h: 720, font: 44, chars: 10 },
  square: { w: 640, h: 640, font: 50, chars: 14 },
  wide: { w: 1280, h: 720, font: 64, chars: 22 },
};

function shapeOf(r) {
  if (!r.width || !r.height) return 'square';
  const ratio = r.height / r.width;
  return ratio > 1.3 ? 'tall' : ratio < 0.77 ? 'wide' : 'square';
}

function wrapWords(text, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + ' ' + word).length > max) {
      lines.push(line);
      line = word;
    } else {
      line = line ? line + ' ' + word : word;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

/** A CSS image: an SVG with the name in the middle; the box itself is painted black. */
function labelImage(text, shape = 'square') {
  const key = shape + '|' + text;
  let css = labelCache.get(key);
  if (css) return css;
  const s = SHAPES[shape];
  const esc = (t) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const lines = wrapWords(text.toUpperCase(), s.chars).map(esc);
  const lineHeight = s.font * 1.2;
  const y0 = s.h / 2 - ((lines.length - 1) * lineHeight) / 2;
  const tspans = lines.map((l, i) => `<tspan x="${s.w / 2}" y="${y0 + i * lineHeight}">${l}</tspan>`).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" id="${MARK}" viewBox="0 0 ${s.w} ${s.h}">` +
    (lines.length
      ? `<text fill="#d8cfb4" font-family="Arial, sans-serif" font-size="${s.font}" font-weight="700" ` +
        `letter-spacing="2" text-anchor="middle" dominant-baseline="middle">${tspans}</text>`
      : '') +
    `</svg>`;
  css = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  labelCache.set(key, css);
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
    // Home page heroes are videos whose still picture is the poster, often with no video address yet.
    return { via: 'media', url: el.src || (source && source.src) || el.currentSrc || el.poster };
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

  // decision: { text, min } = cover with this text if the art is at least min px on its longest side.
  let decision = null;
  if (target && target.kind === 'promo') decision = resolvePromo(el);
  else if (target && wants(target)) decision = { text: labelText(target), min: inChampSelect(el) ? CONFIG.champSelectMinSize : 0 };

  let label = null;
  if (decision) {
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height);
    // size 0 = not on screen yet: cover now so it can't flash when it appears.
    if (size === 0 || size >= decision.min) label = labelImage(decision.text, shapeOf(r));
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
    attributeFilter: ['src', 'srcset', 'poster', 'style', 'class'],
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
    const big = Math.max(r.width, r.height) >= 200;
    if (el.tagName === 'CANVAS' && big) {
      items.push({ url: '(canvas)', size: `${Math.round(r.width)}x${Math.round(r.height)}`, via: 'canvas', art: 'unknown', covered: false, where: where(el) });
      return;
    }
    if (!url || ((url.startsWith('data:') || url.startsWith('blob:')) && !big)) return;
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      items.push({ url: url.slice(0, 40), size: `${Math.round(r.width)}x${Math.round(r.height)}`, via, art: 'unknown', covered: !!st, where: where(el) });
      return;
    }
    const t = classify(url);
    items.push({
      url: shortUrl(url),
      size: `${Math.round(r.width)}x${Math.round(r.height)}`,
      via,
      art: t ? (t.skin || (t.champ ? t.champ.name : t.kind)) : 'no',
      covered: !!st,
      text: t && t.kind === 'promo' ? (nearbyText(el) || '').slice(0, 80) : undefined,
      where: where(el),
    });
  });
  // Every large element with anything image-like about it, for art drawn in unusual ways
  // (SVG images, masks, posters, lazy-loaded images...).
  const large = [];
  const short = (v) => (v && v !== 'none' ? String(v).slice(0, 160) : undefined);
  walk(document.documentElement, (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 250 || r.height < 150) return;
    const view = el.ownerDocument.defaultView;
    const cs = view.getComputedStyle(el);
    const info = {
      tag: el.tagName.toLowerCase(),
      size: `${Math.round(r.width)}x${Math.round(r.height)}`,
      src: short(el.getAttribute('src')),
      href: short(el.getAttribute('href') || el.getAttribute('xlink:href')),
      poster: short(el.getAttribute('poster')),
      srcset: short(el.getAttribute('srcset')),
      dataSrc: short(el.getAttribute('data-src')),
      bg: short(cs.backgroundImage),
      mask: short(cs.webkitMaskImage || cs.maskImage),
      content: short(cs.content !== 'normal' ? cs.content : null),
      before: short(view.getComputedStyle(el, '::before').backgroundImage),
      after: short(view.getComputedStyle(el, '::after').backgroundImage),
    };
    const interesting = /^(img|video|canvas|image|svg|picture|object|embed|iframe)$/.test(info.tag) ||
      info.src || info.href || info.poster || info.srcset || info.dataSrc || info.bg || info.mask || info.content || info.before || info.after;
    if (!interesting) return;
    for (const k of Object.keys(info)) if (info[k] === undefined) delete info[k];
    info.where = where(el);
    large.push(info);
  });
  return JSON.stringify({ plugin: 'splash-cover', champsLoaded, champSelectMinSize: CONFIG.champSelectMinSize, view: `${innerWidth}x${innerHeight}`, frames, items: items.slice(0, 250), large: large.slice(0, 60) }, null, 1);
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
  loadChampions()
    .then(() => {
      buildChampNameRe();
      rescan();
      return loadSkins();
    })
    .then(rescan);
  window.splashCover = { config: CONFIG, rescan, report, diagnose };
}
