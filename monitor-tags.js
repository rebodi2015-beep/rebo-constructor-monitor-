/**
 * Monitor de Marcajes — Constructor.io (DOM) + GA4 (envíos)
 * Banderas: Paris, Easy, Jumbo, Santaisabel (SISA CL)
 *
 * v4 — nov/2026
 *  - FIX: cada página se carga UNA vez y se evalúan todos sus checks mientras está cargada.
 *         En v3 la sección 6 (Carruseles ATC Home) se medía sobre la PDP: la pestaña nunca volvía a la home.
 *  - FIX: sección 3 (Search PLP) se mide en la página de resultados de búsqueda (searchUrl), no en la categoría.
 *         La categoría (Browse) ahora chequea lo mismo que las colecciones: browse, filtros, num-results e item-id.
 *  - FIX: item-id de autocomplete se busca DENTRO del autocomplete (antes daba OK con la grilla de resultados).
 *  - FIX: cookies/popups: botón exacto (rol button + texto completo) en vez de texto parcial en cualquier
 *         elemento ("OK" matcheaba "Facebook", "cookies", "Wok"… y el robot clickeaba links o productos).
 *         Primero se acepta el banner de cookies de forma explícita; se registra cómo se aceptó.
 *  - NUEVO: módulo GA4 (por ahora solo Jumbo). Lee los envíos a GA4 (/g/collect, también server-side GTM)
 *           y los BLOQUEA antes de que salgan: el robot no suma visitas falsas a los datos reales.
 *           Lee además window.dataLayer, para separar "problema del front" de "problema de GTM".
 *  - NUEVO: "Lo que vio el robot hoy": foto de eventos GA4 y del dataLayer por página.
 *  - GA4: los checks que todavía no confirma el plan de medición son PROVISIONALES: no dan rojo hasta
 *         haberse visto OK al menos una vez (estado NO VISTO). Los "required" dan MISSING siempre.
 *  - Sin cambios en el workflow ni en package.json: mismos archivos de salida (index.html, data/history.json).
 *
 * v3 — reescritura según lista de atributos esenciales de Constructor (Luis Nunez, jul/2026):
 *  - Matriz condicional banner × página × atributo (fin de falsos positivos)
 *  - item-variation-id: esencial SOLO en Paris (resto usa Deduplicador de Variaciones → N/A)
 *  - Recomendaciones: SOLO Paris (Easy/Jumbo/SISA no tienen Constructor Recommendations → N/A)
 *  - price/btn en PLP: condicionados a que exista add_to_cart en esa PLP (auto-detección)
 *  - result-id: movido a Recomendaciones (no es de Search PLP)
 *  - Nuevas superficies: Browse (categoría + colección), carruseles home con ATC, autocomplete item-section
 *  - Browse-colección: URL en placeholder por banner hasta que Constructor pase el ejemplo (marca N/V)
 *  - Disclaimer visible: valida PRESENCIA, no exactitud del dato (feedback Constructor)
 *
 * PENDIENTE DE VERIFICACIÓN (no confirmado por Diego al momento de esta versión):
 *  - Que Santaisabel.cl == SISA CL en los logs de Constructor (Luis valida "SisaCL")
 *  - URLs de Browse-colección Constructor por banner
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// MONITOR_OUT_DIR solo se usa en pruebas locales; en GitHub Actions queda la raíz del repo (igual que v3).
const OUT_DIR = process.env.MONITOR_OUT_DIR ? path.resolve(process.env.MONITOR_OUT_DIR) : __dirname;
const DATA_DIR = path.join(OUT_DIR, 'data');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
const OUTPUT_HTML = path.join(OUT_DIR, 'index.html');
const MAX_HISTORY_PER_SITE = 30;

// ─────────────────────────────────────────
// SITIOS
// browseCollectionUrl: PLACEHOLDER hasta que Constructor pase ejemplo de Colección.
// ─────────────────────────────────────────
const DEFAULT_SITES = [
  {
    key: 'paris',
    name: 'Paris.cl',
    sisa: false,
    hasRecommendations: true,   // único banner con Constructor Recommendations
    usesVariationDedup: false,  // Paris NO usa Deduplicador → variation-id es esencial
    homeUrl: 'https://www.paris.cl',
    searchUrl: 'https://www.paris.cl/search?q=televisor',
    plpUrl: 'https://www.paris.cl/electro/television/televisores-led/',
    // Patrón de link de colecciones en home. AJUSTAR: confirmar patrón real de Paris.
    collectionLinkPatterns: ['/search?', '/collection'],
    pdpUrl: 'https://www.paris.cl/qled-smart-tv-55-4k-vision-ai-q7fa-2025-128009999.html',
  },
  {
    key: 'easy',
    name: 'Easy.cl',
    sisa: false,
    hasRecommendations: false,
    usesVariationDedup: true,   // usa Deduplicador → variation-id N/A
    homeUrl: 'https://www.easy.cl',
    searchUrl: 'https://www.easy.cl/busqueda?ft=silla',
    plpUrl: 'https://www.easy.cl/muebles/muebles-de-oficina/sillas-de-escritorio',
    // AJUSTAR: confirmar patrón real de Easy.
    collectionLinkPatterns: ['/busca?', '/busqueda?'],
    pdpUrl: 'https://www.easy.cl/silla-de-escritorio-rio-negro-contatto-1322002/p',
  },
  {
    key: 'jumbo',
    name: 'Jumbo.cl',
    sisa: false,
    hasRecommendations: false,
    usesVariationDedup: true,
    homeUrl: 'https://www.jumbo.cl',
    searchUrl: 'https://www.jumbo.cl/busqueda?ft=leche',
    plpUrl: 'https://www.jumbo.cl/lacteos-y-quesos/leches/leche-liquida',
    // Confirmado por Diego: colecciones de home apuntan a /busca?fq=...
    collectionLinkPatterns: ['/busca?fq=', '/busca?'],
    pdpUrl: 'https://www.jumbo.cl/leche-soprole-natural-1-litro/p',
    // GA4 (v4). Arranca solo con Jumbo; para sumar otro banner, copiar este bloque.
    ga4: {
      enabled: true,
      // IDs de medición esperados (G-XXXX). Vacío = se registran los que aparezcan (foto base).
      expectedIds: ['G-XLPL1HXJ24', 'G-263BD8JJ77'],   // IDs observados en jumbo.cl (home), nov/2026
      // Selector exacto del botón "aceptar" del banner de cookies de Jumbo.
      // Vacío = se prueban los gestores de cookies más comunes y botones "Aceptar…" con texto exacto.
      // Completar después de la primera corrida (el dashboard muestra con qué se aceptó).
      consentAcceptSelectors: [],
    },
  },
  {
    key: 'santaisabel',
    name: 'Santaisabel.cl',
    sisa: true,                 // ⚠️ verificar que == SisaCL en logs de Constructor
    hasRecommendations: false,
    usesVariationDedup: true,
    homeUrl: 'https://www.santaisabel.cl',
    searchUrl: 'https://www.santaisabel.cl/busqueda?ft=pan',
    plpUrl: 'https://www.santaisabel.cl/panaderia-y-pasteleria/panaderia-envasada/pan-de-molde',
    // AJUSTAR: mismo patrón que Jumbo probablemente (stack VTEX Cencosud), confirmar.
    collectionLinkPatterns: ['/busca?fq=', '/busca?'],
    pdpUrl: 'https://www.santaisabel.cl/pan-de-molde-blanco-ideal-bolsa-700-g-tipo-sa/p',
  },
];

// MONITOR_SITES_FILE (JSON con la misma forma) reemplaza la lista: solo para pruebas locales.
const SITES = process.env.MONITOR_SITES_FILE
  ? JSON.parse(fs.readFileSync(process.env.MONITOR_SITES_FILE, 'utf-8'))
  : DEFAULT_SITES;

// ─────────────────────────────────────────
// PÁGINAS
// Cada página declara su URL y si debe auto-detectar add_to_cart
// (para condicionar price/btn en PLP y carruseles).
// ─────────────────────────────────────────
const PAGES = {
  home:   { urlKey: 'homeUrl' },
  search: { urlKey: 'searchUrl' },
  plp:    { urlKey: 'plpUrl' },            // Browse categoría (URL fija estable)
  pdp:    { urlKey: 'pdpUrl' },
};

// Cuántas colecciones de home seguir por banner (descubrimiento dinámico)
const MAX_COLLECTIONS_PER_SITE = 6;

// Tags de Browse que se chequean en cada colección descubierta.
// (variation-id se agrega solo para Paris en runtime)
const COLLECTION_TAG_CHECKS = [
  { label: 'data-cnstrc-browse',       selector: '[data-cnstrc-browse]' },
  { label: 'data-cnstrc-filter-name',  selector: '[data-cnstrc-filter-name]' },
  { label: 'data-cnstrc-filter-value', selector: '[data-cnstrc-filter-value]' },
  { label: 'data-cnstrc-num-results',  selector: '[data-cnstrc-num-results]' },
  { label: 'data-cnstrc-item-id',      selector: '[data-cnstrc-item-id]' },
];

// ─────────────────────────────────────────
// MATRIZ DE CHECKS (según lista esencial de Constructor)
//
// Cada check declara:
//  - section, label, page, y (selector | expr)
//  - applies(site): función que decide si el atributo aplica a ESE banner
//  - conditional: 'atc'  → solo se exige si la página tiene add_to_cart
//  - notVerifiable: true → depende de interacción (no verificable en scraping pasivo)
//
// applies() devuelve true=esencial, false=N/A (no penaliza el score)
// ─────────────────────────────────────────
const ALWAYS = () => true;
const ONLY_PARIS = (s) => !s.usesVariationDedup;        // variation-id solo Paris
const ONLY_RECS = (s) => s.hasRecommendations;          // recomendaciones solo Paris

const TAG_CHECKS = [
  // ── 1 — Global / Window ─────────────────
  { section: '1 — Global (Window)', label: 'window.cnstrc.userId', page: 'home', type: 'window',
    expr: 'window.cnstrc && !!window.cnstrc.userId', applies: ALWAYS },
  { section: '1 — Global (Window)', label: 'purchaseData (estructura completa)', page: 'pdp', type: 'window',
    expr: 'window.cnstrc && !!window.cnstrc.purchaseData', applies: ALWAYS, requiresCheckout: true },

  // ── 2 — Autocomplete ────────────────────
  { section: '2 — Autocomplete', label: 'data-cnstrc-search-form', page: 'home', type: 'selector',
    selector: '[data-cnstrc-search-form]', applies: ALWAYS },
  { section: '2 — Autocomplete', label: 'data-cnstrc-search-input', page: 'home', type: 'selector',
    selector: '[data-cnstrc-search-input]', applies: ALWAYS },
  { section: '2 — Autocomplete', label: 'data-cnstrc-search-submit-btn', page: 'home', type: 'selector',
    selector: '[data-cnstrc-search-submit-btn]', applies: ALWAYS },
  { section: '2 — Autocomplete', label: 'data-cnstrc-autosuggest', page: 'search', type: 'selector',
    selector: '[data-cnstrc-autosuggest]', applies: ALWAYS, notVerifiable: true },
  { section: '2 — Autocomplete', label: 'data-cnstrc-item-section', page: 'search', type: 'selector',
    selector: '[data-cnstrc-item-section]', applies: ALWAYS, notVerifiable: true },
  // v4: se busca DENTRO del autocomplete. En v3 daba OK con los productos de la grilla de resultados.
  { section: '2 — Autocomplete', label: 'data-cnstrc-item-id (autocomplete)', page: 'search', type: 'selector',
    selector: '[data-cnstrc-autosuggest] [data-cnstrc-item-id]', applies: ALWAYS, notVerifiable: true },

  // ── 3 — Search PLP ──────────────────────
  // v4: se mide en la página de resultados de búsqueda (searchUrl). En v3 se medía en la categoría.
  { section: '3 — Search PLP', label: 'data-cnstrc-search', page: 'search', type: 'selector',
    selector: '[data-cnstrc-search]', applies: ALWAYS },
  { section: '3 — Search PLP', label: 'data-cnstrc-num-results', page: 'search', type: 'selector',
    selector: '[data-cnstrc-num-results]', applies: ALWAYS },
  { section: '3 — Search PLP', label: 'data-cnstrc-item-id (PLP)', page: 'search', type: 'selector',
    selector: '[data-cnstrc-item-id]', applies: ALWAYS },
  { section: '3 — Search PLP', label: 'data-cnstrc-item-variation-id (PLP)', page: 'search', type: 'selector',
    selector: '[data-cnstrc-item-variation-id]', applies: ONLY_PARIS },
  { section: '3 — Search PLP', label: 'data-cnstrc-item-price (PLP)', page: 'search', type: 'selector',
    selector: '[data-cnstrc-item-price]', applies: ALWAYS, conditional: 'atc' },
  { section: '3 — Search PLP', label: 'data-cnstrc-btn (PLP)', page: 'search', type: 'selector',
    selector: '[data-cnstrc-btn]', applies: ALWAYS, conditional: 'atc' },

  // ── 4 — Browse PLP (Categoría + Colección) ──
  // Nota: reusa plpUrl como categoría; browseCollection como colección (placeholder).
  { section: '4 — Browse PLP', label: 'data-cnstrc-browse', page: 'plp', type: 'selector',
    selector: '[data-cnstrc-browse]', applies: ALWAYS },
  { section: '4 — Browse PLP', label: 'data-cnstrc-filter-name', page: 'plp', type: 'selector',
    selector: '[data-cnstrc-filter-name]', applies: ALWAYS },
  { section: '4 — Browse PLP', label: 'data-cnstrc-filter-value', page: 'plp', type: 'selector',
    selector: '[data-cnstrc-filter-value]', applies: ALWAYS },
  // v4: la categoría chequea lo mismo que las colecciones (antes lo cubría, por error, la sección 3).
  { section: '4 — Browse PLP', label: 'data-cnstrc-num-results (Browse)', page: 'plp', type: 'selector',
    selector: '[data-cnstrc-num-results]', applies: ALWAYS },
  { section: '4 — Browse PLP', label: 'data-cnstrc-item-id (Browse)', page: 'plp', type: 'selector',
    selector: '[data-cnstrc-item-id]', applies: ALWAYS },
  { section: '4 — Browse PLP', label: 'data-cnstrc-item-variation-id (Browse)', page: 'plp', type: 'selector',
    selector: '[data-cnstrc-item-variation-id]', applies: ONLY_PARIS },
  // Nota: las colecciones de home se chequean aparte (descubrimiento dinámico),
  // no como fila fija acá. Ver checkCollections() y sección '4b — Colecciones (Home)'.

  // ── 5 — PDP ─────────────────────────────
  { section: '5 — PDP', label: 'data-cnstrc-product-detail', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-product-detail]', applies: ALWAYS },
  { section: '5 — PDP', label: 'data-cnstrc-item-id (PDP)', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-item-id]', applies: ALWAYS },
  { section: '5 — PDP', label: 'data-cnstrc-item-variation-id (PDP)', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-item-variation-id]', applies: ONLY_PARIS },
  { section: '5 — PDP', label: 'data-cnstrc-item-price (PDP)', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-item-price]', applies: ALWAYS },
  { section: '5 — PDP', label: 'data-cnstrc-btn="add_to_cart" (PDP)', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-btn]', applies: ALWAYS },

  // ── 6 — Carruseles con ATC (home) ───────
  // Solo se exige si el carrusel permite add_to_cart (conditional atc).
  { section: '6 — Carruseles ATC (Home)', label: 'data-cnstrc-item-id (carrusel)', page: 'home', type: 'selector',
    selector: '[data-cnstrc-item-id]', applies: ALWAYS, conditional: 'atc' },
  { section: '6 — Carruseles ATC (Home)', label: 'data-cnstrc-item-variation-id (carrusel)', page: 'home', type: 'selector',
    selector: '[data-cnstrc-item-variation-id]', applies: ONLY_PARIS, conditional: 'atc' },
  { section: '6 — Carruseles ATC (Home)', label: 'data-cnstrc-item-price (carrusel)', page: 'home', type: 'selector',
    selector: '[data-cnstrc-item-price]', applies: ALWAYS, conditional: 'atc' },
  { section: '6 — Carruseles ATC (Home)', label: 'data-cnstrc-btn (carrusel)', page: 'home', type: 'selector',
    selector: '[data-cnstrc-btn]', applies: ALWAYS, conditional: 'atc' },

  // ── 7 — Recomendaciones (solo Paris) ────
  { section: '7 — Recomendaciones', label: 'data-cnstrc-recommendations', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-recommendations]', applies: ONLY_RECS },
  { section: '7 — Recomendaciones', label: 'data-cnstrc-recommendations-pod-id', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-recommendations-pod-id]', applies: ONLY_RECS },
  { section: '7 — Recomendaciones', label: 'data-cnstrc-result-id', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-result-id]', applies: ONLY_RECS },
  { section: '7 — Recomendaciones', label: 'data-cnstrc-num-results (recs)', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-num-results]', applies: ONLY_RECS },
  { section: '7 — Recomendaciones', label: 'data-cnstrc-item-id (recs)', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-item-id]', applies: ONLY_RECS },
  { section: '7 — Recomendaciones', label: 'data-cnstrc-item-variation-id (recs)', page: 'pdp', type: 'selector',
    selector: '[data-cnstrc-item-variation-id]', applies: ONLY_RECS },
];

// ─────────────────────────────────────────
// COOKIES Y POPUPS (v4)
// v3 buscaba texto PARCIAL y sin mayúsculas en CUALQUIER elemento: "OK" matcheaba
// "Facebook", "cookies", "Wok"… y el robot podía hacer clic en links o productos.
// v4: 1) acepta el banner de cookies de forma explícita (selector del banner o gestor conocido),
//     2) cierra otros popups solo con BOTONES cuyo texto completo coincide.
// ('Ingresar dirección' sale de la lista: abre el formulario de dirección en vez de cerrarlo.)
// ─────────────────────────────────────────
const COMMON_CONSENT_SELECTORS = [
  '#onetrust-accept-btn-handler',                               // OneTrust
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',     // Cookiebot
  '#didomi-notice-agree-button',                                // Didomi
  '#truste-consent-button',                                     // TrustArc
  'button[data-testid="uc-accept-all-button"]',                 // Usercentrics
  '.cky-btn-accept',                                            // CookieYes
];
const CONSENT_BUTTON_TEXTS = [
  'Aceptar todas las cookies', 'Aceptar todas', 'Aceptar todo', 'Aceptar cookies',
  'Aceptar y continuar', 'Aceptar', 'Acepto', 'Permitir todas',
];
const DISMISS_BUTTON_TEXTS = [
  'Entendido', 'Continuar', 'Cerrar', 'OK', 'Más tarde', 'Ahora no', 'No, gracias', 'Confirmar',
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Texto completo del botón, sin importar mayúsculas ni espacios alrededor
const exactText = (t) => new RegExp(`^\\s*${escapeRe(t)}\\s*$`, 'i');

async function clickFirstVisible(locator) {
  const n = await locator.count().catch(() => 0);
  for (let i = 0; i < Math.min(n, 3); i++) {
    const el = locator.nth(i);
    if (await el.isVisible().catch(() => false)) {
      await el.click({ timeout: 1500 }).catch(() => {});
      return true;
    }
  }
  return false;
}

// Devuelve cómo se aceptó el banner (se muestra en el dashboard) o null si no había banner visible.
async function acceptCookies(page, site) {
  const own = (site && site.ga4 && site.ga4.consentAcceptSelectors) || [];
  for (const sel of [...own, ...COMMON_CONSENT_SELECTORS]) {
    if (await clickFirstVisible(page.locator(sel))) return `selector ${sel}`;
  }
  for (const text of CONSENT_BUTTON_TEXTS) {
    if (await clickFirstVisible(page.getByRole('button', { name: exactText(text) }))) return `botón "${text}"`;
  }
  return null;
}

async function dismissModals(page, site = {}) {
  let consentAction = null;
  try {
    consentAction = await acceptCookies(page, site);
    if (consentAction) await page.waitForTimeout(800);
    for (const text of DISMISS_BUTTON_TEXTS) {
      if (await clickFirstVisible(page.getByRole('button', { name: exactText(text) }))) {
        await page.waitForTimeout(400);
      }
    }
  } catch {}
  return consentAction;
}

// Detecta si una página tiene add_to_cart de Constructor (para checks condicionales)
async function pageHasATC(page) {
  try {
    const el = await page.$('[data-cnstrc-btn="add_to_cart"], [data-cnstrc-btn]');
    return el !== null;
  } catch { return false; }
}

// ─────────────────────────────────────────
// POLLING — reintenta antes de marcar MISSING
// ─────────────────────────────────────────
async function pollCheck(page, tag, attempts = 6, delayMs = 1000) {
  for (let i = 0; i < attempts; i++) {
    try {
      let found = false;
      if (tag.type === 'window') {
        found = await page.evaluate(`(() => { try { return !!(${tag.expr}); } catch(e) { return false; } })()`);
      } else if (tag.type === 'selector') {
        found = (await page.$(tag.selector)) !== null;
      }
      if (found) return true;
    } catch {}
    await page.waitForTimeout(delayMs);
  }
  return false;
}

// ─────────────────────────────────────────
// COLECCIONES DE HOME — descubrimiento dinámico
// Levanta la home, junta los <a> que matcheen los patrones del banner,
// sigue hasta MAX_COLLECTIONS_PER_SITE y chequea los tags de Browse en cada una.
// Devuelve: { measured: [{url, tags:{...}, pct}], summaryPct, discovered }
// ─────────────────────────────────────────
async function discoverCollectionLinks(page, site) {
  // Junta todos los href visibles y filtra por los patrones del banner.
  const hrefs = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('a[href]').forEach(a => out.push(a.getAttribute('href')));
    return out;
  });

  const patterns = site.collectionLinkPatterns || [];
  const seen = new Set();
  const matched = [];
  for (const href of hrefs) {
    if (!href) continue;
    if (!patterns.some(p => href.includes(p))) continue;
    // Normalizo a URL absoluta
    let abs;
    try { abs = new URL(href, site.homeUrl).toString(); } catch { continue; }
    if (seen.has(abs)) continue;      // dedup: un mismo destino puede estar linkeado 2 veces
    seen.add(abs);
    matched.push(abs);
    if (matched.length >= MAX_COLLECTIONS_PER_SITE) break;
  }
  return matched;
}

async function checkCollections(context, site) {
  const page = await context.newPage();
  const result = { measured: [], summaryPct: null, discovered: 0 };

  try {
    await page.goto(site.homeUrl, { waitUntil: 'networkidle', timeout: 60000 }).catch(async () => {
      await page.goto(site.homeUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    });
    await dismissModals(page, site);
    await page.waitForTimeout(3000);

    const links = await discoverCollectionLinks(page, site);
    result.discovered = links.length;

    if (links.length === 0) {
      // Home sin bloques de colección reconocibles ese día → N/V, no penaliza.
      console.log(`  ⚠️  ${site.name}: 0 colecciones descubiertas (patrón: ${(site.collectionLinkPatterns||[]).join(', ')})`);
      await page.close();
      return result;
    }

    console.log(`  🔗 ${site.name}: ${links.length} colecciones descubiertas`);

    // Tags a chequear: base + variation-id solo si Paris
    const checks = [...COLLECTION_TAG_CHECKS];
    if (!site.usesVariationDedup) {
      checks.push({ label: 'data-cnstrc-item-variation-id', selector: '[data-cnstrc-item-variation-id]' });
    }

    let okColls = 0;
    for (const url of links) {
      const collResult = { url, tags: {}, pct: 0 };
      try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(async () => {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
        });
        await dismissModals(page, site);
        await page.waitForTimeout(3000);

        let ok = 0;
        for (const c of checks) {
          const found = await pollCheck(page, { type: 'selector', selector: c.selector }, 4, 900);
          collResult.tags[c.label] = found ? 'OK' : 'MISSING';
          if (found) ok++;
        }
        collResult.pct = Math.round((ok / checks.length) * 100);
        if (collResult.pct === 100) okColls++;
        console.log(`     ${collResult.pct === 100 ? '✅' : '⚠️'} ${collResult.pct}% — ${url.slice(0, 70)}`);
      } catch (err) {
        collResult.error = err.message;
        console.log(`     ❌ error — ${url.slice(0, 70)}: ${err.message}`);
      }
      result.measured.push(collResult);
    }

    // Summary: % de colecciones con todos los tags OK
    result.summaryPct = links.length > 0 ? Math.round((okColls / links.length) * 100) : null;
  } catch (err) {
    console.log(`  ⚠️  ${site.name}: no se pudo procesar colecciones: ${err.message}`);
  }

  await page.close();
  return result;
}

// ─────────────────────────────────────────
// GA4 (v4)
// El robot NO deja salir ningún envío a GA4: lo lee y lo descarta (en la página y en la red).
// Formato GA4: …/g/collect?v=2&tid=G-XXXX (también server-side GTM con dominio propio).
// Un mismo envío puede traer varios eventos: uno por línea en el body.
// ─────────────────────────────────────────
const GA4_WAIT_MS = 8000;    // espera máxima por página para que lleguen los eventos esperados
const GA4_FLUSH_MS = 2000;   // espera final para capturar lo que se envía al salir de la última página

const isGa4Enabled = (site) => !!(site && site.ga4 && site.ga4.enabled);

function isGa4Hit(urlString) {
  try {
    const u = new URL(urlString);
    return u.searchParams.get('v') === '2' && /^G-[A-Z0-9]+$/i.test(u.searchParams.get('tid') || '');
  } catch { return false; }
}

// Devuelve un evento por línea del body (o uno solo si todo viene en la URL).
function parseGa4Hit(urlString, body) {
  const u = new URL(urlString);
  const shared = Object.fromEntries(u.searchParams.entries());
  const lines = String(body || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return (lines.length ? lines : ['']).map(line => {
    const p = { ...shared, ...Object.fromEntries(new URLSearchParams(line).entries()) };
    return { host: u.host, tid: p.tid || null, en: p.en || null, dl: p.dl || null, gcs: p.gcs || null, p };
  }).filter(e => e.en);
}

// gcs = "G1" + ad_storage + analytics_storage (1 = otorgado). G111 todo otorgado, G100 todo denegado.
function analyticsConsentFromGcs(gcs) {
  if (!gcs || !/^G1[01]{2}$/.test(gcs)) return null;
  return gcs[3] === '1' ? 'otorgado' : 'denegado';
}

// Parámetros mínimos por evento. Ítems: pr1, pr2… con campos "id…~nm…~pr…" (basta id o nombre).
const GA4_PARAM_CHECKS = {
  items: (p) => /(^|~)(id|nm)[^~]+/.test(p.pr1 || ''),
  search_term: (p) => !!(p['ep.search_term'] || p['ep.searchTerm']),
  currency: (p) => !!p.cu,
};

// Matriz GA4 — PROVISIONAL hasta cruzarla con el plan de medición de Analítica.
//  required: true  → si falta, MISSING siempre.
//  required: false → provisional: si nunca apareció, NO VISTO (no penaliza);
//                    si alguna vez dio OK y hoy falta, MISSING (y rojo de "se rompió hoy").
const GA4_CHECKS = [
  { section: 'GA4 — Home', label: 'GA4 activo (home)', page: 'home', kind: 'any', required: true },
  { section: 'GA4 — Home', label: 'page_view (home)', page: 'home', events: ['page_view'], required: true },
  { section: 'GA4 — Home', label: 'view_item_list (home)', page: 'home', events: ['view_item_list'], needs: ['items'] },
  { section: 'GA4 — Home', label: 'view_promotion (home)', page: 'home', events: ['view_promotion'] },   // visto en Jumbo (6 envíos en home), provisional

  { section: 'GA4 — Búsqueda', label: 'GA4 activo (búsqueda)', page: 'search', kind: 'any', required: true },
  { section: 'GA4 — Búsqueda', label: 'page_view (búsqueda)', page: 'search', events: ['page_view'], required: true },
  { section: 'GA4 — Búsqueda', label: 'search / view_search_results', page: 'search', events: ['search', 'view_search_results'], needs: ['search_term'] },
  { section: 'GA4 — Búsqueda', label: 'view_item_list (búsqueda)', page: 'search', events: ['view_item_list'], needs: ['items'] },

  { section: 'GA4 — Categoría', label: 'GA4 activo (categoría)', page: 'plp', kind: 'any', required: true },
  { section: 'GA4 — Categoría', label: 'page_view (categoría)', page: 'plp', events: ['page_view'], required: true },
  { section: 'GA4 — Categoría', label: 'view_item_list (categoría)', page: 'plp', events: ['view_item_list'], needs: ['items'] },

  { section: 'GA4 — PDP', label: 'GA4 activo (PDP)', page: 'pdp', kind: 'any', required: true },
  { section: 'GA4 — PDP', label: 'page_view (PDP)', page: 'pdp', events: ['page_view'], required: true },
  { section: 'GA4 — PDP', label: 'view_item (PDP)', page: 'pdp', events: ['view_item'], needs: ['items', 'currency'] },
];

// Bloqueo EN LA PÁGINA (corre antes que cualquier script del sitio, en todos los frames).
// Necesario porque los envíos que GA4 hace al SALIR de una página (sendBeacon en pagehide,
// p. ej. user_engagement) no pasan por route(): en la prueba local uno se escapó.
// Envuelve sendBeacon / fetch / XHR: si la URL es un envío GA4, lo reporta al robot y NO lo manda.
// Usa Proxy para que el sitio siga viendo funciones "nativas".
function ga4BlockerInit() {
  const isGa4 = (u) => {
    try {
      const x = new URL(String(u), location.href);
      return x.searchParams.get('v') === '2' && /^G-[A-Z0-9]+$/i.test(x.searchParams.get('tid') || '');
    } catch (e) { return false; }
  };
  const abs = (u) => { try { return new URL(String(u), location.href).toString(); } catch (e) { return String(u); } };
  const report = (url, body) => {
    const send = (b) => { try { if (window.__ga4Capture) window.__ga4Capture(abs(url), b == null ? '' : String(b)); } catch (e) {} };
    try {
      if (body && typeof body.text === 'function') body.text().then(send, () => send(''));   // Blob / Request
      else send(body);
    } catch (e) { send(''); }
  };
  const wrap = (owner, name, handler) => {
    const d = owner && Object.getOwnPropertyDescriptor(owner, name);
    if (!d || typeof d.value !== 'function') return;
    Object.defineProperty(owner, name, Object.assign({}, d, { value: new Proxy(d.value, { apply: handler }) }));
  };
  wrap(window.Navigator && Navigator.prototype, 'sendBeacon', (target, self, args) => {
    if (isGa4(args[0])) { report(args[0], args[1]); return true; }
    return Reflect.apply(target, self, args);
  });
  wrap(Object.prototype.hasOwnProperty.call(window, 'fetch') ? window : (window.Window && Window.prototype), 'fetch', (target, self, args) => {
    const input = args[0];
    const isReq = typeof Request !== 'undefined' && input instanceof Request;
    const url = isReq ? input.url : input;
    if (isGa4(url)) {
      const body = args[1] && args[1].body !== undefined ? args[1].body : (isReq ? input.clone() : undefined);
      report(url, body);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Reflect.apply(target, self, args);
  });
  wrap(window.XMLHttpRequest && XMLHttpRequest.prototype, 'open', (target, self, args) => {
    try { self.__ga4url = isGa4(args[1]) ? args[1] : null; } catch (e) {}
    return Reflect.apply(target, self, args);
  });
  wrap(window.XMLHttpRequest && XMLHttpRequest.prototype, 'send', (target, self, args) => {
    if (self.__ga4url) { report(self.__ga4url, args[0]); return undefined; }
    return Reflect.apply(target, self, args);
  });
}

// Foto del dataLayer: eventos que empuja el front/GTM y el último estado de consentimiento (gtag).
async function snapshotDataLayer(page) {
  try {
    return await page.evaluate(() => {
      const out = { events: {}, consent: null };
      const dl = Array.isArray(window.dataLayer) ? window.dataLayer : [];
      const bump = (k) => { out.events[k] = (out.events[k] || 0) + 1; };
      for (const e of dl) {
        try {
          const isArgs = Object.prototype.toString.call(e) === '[object Arguments]' || Array.isArray(e);
          if (isArgs) {
            if (e[0] === 'consent' && e[2] && e[2].analytics_storage) out.consent = e[2].analytics_storage;
            else if (e[0] === 'event' && typeof e[1] === 'string') bump(`gtag:${e[1]}`);
          } else if (e && typeof e.event === 'string') {
            bump(e.event);
          }
        } catch (err) {}
      }
      return out;
    });
  } catch { return { events: {}, consent: null }; }
}

// Scroll suave hasta abajo y vuelta arriba: dispara listas "lazy" (p. ej. view_item_list).
async function gentleScroll(page) {
  try {
    const h = await page.evaluate(() => (document.body ? document.body.scrollHeight : 0));
    for (let y = 900; y < Math.min(h + 900, 15000); y += 900) {
      await page.evaluate((yy) => window.scrollTo(0, yy), y);
      await page.waitForTimeout(250);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
  } catch {}
}

function samePath(a, b) {
  try {
    const clean = (x) => new URL(x).pathname.replace(/\/+$/, '');
    return clean(a) === clean(b);
  } catch { return false; }
}

// Cada evento se asigna a una página por la URL que reporta GA4 (dl);
// si no trae dl, por la página que se estaba recorriendo cuando se capturó.
function hitsForPage(allHits, pageType, finalUrl) {
  return allHits.filter(h => (h.dl ? samePath(h.dl, finalUrl) : h.activePage === pageType));
}

function pageConsent(hits, dataLayerSnap) {
  for (let i = hits.length - 1; i >= 0; i--) {
    const c = analyticsConsentFromGcs(hits[i].gcs);
    if (c) return c;
  }
  if (dataLayerSnap && dataLayerSnap.consent === 'granted') return 'otorgado';
  if (dataLayerSnap && dataLayerSnap.consent === 'denied') return 'denegado';
  if (hits.length > 0) return 'sin Consent Mode';
  return 'desconocido';
}

function evalGa4Check(check, hits) {
  if (check.kind === 'any') return { found: hits.length > 0, missingParams: [] };
  const matching = hits.filter(h => check.events.includes(h.en));
  if (matching.length === 0) return { found: false, missingParams: [] };
  const needs = check.needs || [];
  if (matching.some(h => needs.every(n => GA4_PARAM_CHECKS[n](h.p)))) return { found: true, missingParams: [] };
  return { found: false, missingParams: needs.filter(n => !matching.some(h => GA4_PARAM_CHECKS[n](h.p))) };
}

// Evalúa todo al final del recorrido. Valores crudos: OK / NOT_FOUND / N/V
// (main resuelve NOT_FOUND a MISSING o NO VISTO según el histórico).
function evaluateGa4(pagesInfo, allHits) {
  const tags = {}, reasons = {}, pages = {};
  for (const [pageType, info] of Object.entries(pagesInfo)) {
    const hits = info.loaded ? hitsForPage(allHits, pageType, info.finalUrl) : [];
    const events = {};
    hits.forEach(h => { events[h.en] = (events[h.en] || 0) + 1; });
    pages[pageType] = {
      url: info.finalUrl, loaded: info.loaded, hits: hits.length, events,
      consent: info.loaded ? pageConsent(hits, info.dataLayer) : '—',
      dataLayer: info.dataLayer ? info.dataLayer.events : {},
    };
  }
  for (const check of GA4_CHECKS) {
    const info = pagesInfo[check.page];
    const pg = pages[check.page];
    if (!info || !info.loaded) {
      tags[check.label] = 'N/V';
      reasons[check.label] = info ? 'la página no cargó' : 'página no recorrida';
      continue;
    }
    const hits = hitsForPage(allHits, check.page, info.finalUrl);
    if (hits.length === 0 && pg.consent !== 'otorgado') {
      // Sin envíos y sin poder confirmar consentimiento: puede ser el banner, no GA4.
      tags[check.label] = 'N/V';
      reasons[check.label] = 'sin envíos y sin consentimiento confirmado (revisar el botón de cookies)';
      continue;
    }
    const r = evalGa4Check(check, hits);
    tags[check.label] = r.found ? 'OK' : 'NOT_FOUND';
    if (!r.found && r.missingParams.length) reasons[check.label] = `llega sin: ${r.missingParams.join(', ')}`;
  }
  return { tags, reasons, pages };
}

async function checkSite(browser, site) {
  console.log(`\n🔍 Chequeando ${site.name}...`);
  const ga4On = isGa4Enabled(site);
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    viewport: { width: 1440, height: 900 },
    locale: 'es-CL',
    // Con GA4 activo se bloquean los service workers: si uno atendiera los envíos,
    // route() no los vería y saldrían a GA4.
    ...(ga4On ? { serviceWorkers: 'block' } : {}),
  });

  // GA4: capturar y BLOQUEAR todos los envíos (nada llega a Google). Aplica también a colecciones.
  const ga4Hits = [];
  let ga4Blocked = 0;
  let activePage = null;
  if (ga4On) {
    // 1ª red: en la página (sendBeacon / fetch / XHR), también al salir de cada página.
    await context.exposeBinding('__ga4Capture', (source, url, body) => {
      try { parseGa4Hit(url, body).forEach(e => ga4Hits.push({ ...e, activePage })); } catch {}
      ga4Blocked++;
    });
    await context.addInitScript(ga4BlockerInit);
    // 2ª red: a nivel de red, por si algún envío no pasa por esas funciones (p. ej. un pixel de imagen).
    await context.route((url) => isGa4Hit(url.toString()), async (route) => {
      const req = route.request();
      try { parseGa4Hit(req.url(), req.postData()).forEach(e => ga4Hits.push({ ...e, activePage })); } catch {}
      ga4Blocked++;
      await route.abort('blockedbyclient').catch(() => {});
    });
  }

  const page = await context.newPage();
  const results = {};
  const pagesInfo = {};
  let consentAction = null;

  // Checks que no necesitan cargar nada
  for (const tag of TAG_CHECKS) {
    if (!tag.applies(site)) results[tag.label] = 'N/A';            // variation-id / recs donde no aplica
    else if (tag.requiresCheckout) results[tag.label] = 'N/V';     // purchaseData: requiere checkout
  }

  // v4: UNA carga por página y TODOS sus checks mientras está cargada.
  // (v3 cacheaba "ya cargada" y la sección 6 de la home terminaba midiéndose sobre la PDP.)
  for (const pageType of Object.keys(PAGES)) {
    const pageTags = TAG_CHECKS.filter(t => t.page === pageType && !(t.label in results));
    const needsGa4 = ga4On && GA4_CHECKS.some(c => c.page === pageType);
    if (pageTags.length === 0 && !needsGa4) continue;

    const url = site[PAGES[pageType].urlKey];
    activePage = pageType;
    let loaded = false;
    if (url && !url.includes('PLACEHOLDER')) {
      try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
        loaded = true;
      } catch (err) {
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
          loaded = true;
        } catch (err2) {
          console.log(`  ⚠️  No se pudo cargar ${pageType} (${url}): ${err2.message}`);
        }
      }
    }
    if (loaded) {
      const action = await dismissModals(page, site);
      if (action && !consentAction) consentAction = action;
      await page.waitForTimeout(3500);
    }
    const hasATC = loaded ? await pageHasATC(page) : false;

    // ── Constructor (DOM)
    for (const tag of pageTags) {
      if (!loaded) { results[tag.label] = 'N/V'; continue; }                                  // página caída o placeholder
      if (tag.conditional === 'atc' && !hasATC) { results[tag.label] = 'N/A'; continue; }     // sin add_to_cart en esa página
      try {
        const found = await pollCheck(page, tag);
        results[tag.label] = found ? 'OK' : (tag.notVerifiable ? 'N/V' : 'MISSING');
        console.log(`  ${found ? '✅' : '❌'} ${tag.label}`);
      } catch (err) {
        results[tag.label] = 'N/V';
      }
    }

    // ── GA4: scroll (listas lazy), espera de eventos y foto del dataLayer
    if (needsGa4) {
      const finalUrl = loaded ? page.url() : url;
      if (loaded) {
        await gentleScroll(page);
        const expected = GA4_CHECKS.filter(c => c.page === pageType && c.events);
        const t0 = Date.now();
        while (Date.now() - t0 < GA4_WAIT_MS) {
          const hits = hitsForPage(ga4Hits, pageType, finalUrl);
          if (expected.every(c => hits.some(h => c.events.includes(h.en)))) break;
          await page.waitForTimeout(500);
        }
      }
      pagesInfo[pageType] = { loaded, finalUrl, dataLayer: loaded ? await snapshotDataLayer(page) : null };
    }
  }

  let ga4 = null;
  if (ga4On) {
    // Salir de la última página dispara los envíos "al salir" (p. ej. user_engagement).
    activePage = null;
    await page.goto('about:blank').catch(() => {});
    await page.waitForTimeout(GA4_FLUSH_MS);
    const ev = evaluateGa4(pagesInfo, ga4Hits);
    const ids = [...new Set(ga4Hits.map(h => h.tid).filter(Boolean))];
    const expectedIds = site.ga4.expectedIds || [];
    ga4 = {
      tags: ev.tags,
      reasons: ev.reasons,
      meta: {
        pages: ev.pages,
        ids,
        hosts: [...new Set(ga4Hits.map(h => h.host))],
        unexpectedIds: expectedIds.length ? ids.filter(i => !expectedIds.includes(i)) : [],
        consentAction,
        blocked: ga4Blocked,
      },
    };
    console.log(`  📡 GA4: ${ga4Blocked} envíos capturados y bloqueados · IDs: ${ids.join(', ') || '—'} · cookies: ${consentAction || 'sin banner visible'}`);
  }

  // Colecciones de home (descubrimiento dinámico) — reusa el mismo context (y el bloqueo de GA4)
  console.log(`  🧭 ${site.name}: chequeando colecciones de home...`);
  const collections = await checkCollections(context, site);
  if (ga4) ga4.meta.blocked = ga4Blocked;   // incluye lo bloqueado durante colecciones

  await context.close();
  return { results, collections, ga4 };
}

// ─────────────────────────────────────────
// HISTORIAL
// ─────────────────────────────────────────
function loadHistory() {
  let history = {};
  if (fs.existsSync(HISTORY_PATH)) {
    try { history = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8')); } catch { history = {}; }
  }
  return history;
}

function saveHistory(history) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2));
}

function todayStr() {
  if (process.env.MONITOR_TODAY) return process.env.MONITOR_TODAY;   // solo pruebas locales
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}

// Score cuenta SOLO atributos aplicables y verificables para ESE banner.
// N/A y N/V no penalizan (esto elimina los falsos positivos del %).
function scoreOf(site, tagResults) {
  const applicable = TAG_CHECKS.filter(t => {
    if (typeof t.applies === 'function' && !t.applies(site)) return false;
    if (t.requiresCheckout || t.notVerifiable) return false;
    return true;
  });
  let ok = 0, counted = 0;
  for (const t of applicable) {
    const v = tagResults[t.label];
    if (v === 'N/A' || v === 'N/V' || v === undefined || v === '—') continue;
    counted++;
    if (v === 'OK') ok++;
  }
  const pct = counted > 0 ? Math.round((ok / counted) * 100) : 0;
  return { ok, total: counted, pct };
}

// ─────────────────────────────────────────
// GA4 — resolución contra el histórico y score
// NOT_FOUND → MISSING si el check es "required" o si alguna vez dio OK; si no, NO VISTO.
// Así un nombre de evento mal adivinado no da rojo el día 1, pero cualquier cosa que
// funcionó y deja de llegar sí se marca (mismo criterio de "se rompió hoy" que Constructor).
// ─────────────────────────────────────────
function resolveGa4(rawTags, siteHistory) {
  const out = {};
  for (const check of GA4_CHECKS) {
    const v = rawTags[check.label];
    if (v !== 'NOT_FOUND') { out[check.label] = v || '—'; continue; }
    const seenBefore = (siteHistory || []).some(h => h.ga4 && h.ga4.tags && h.ga4.tags[check.label] === 'OK');
    out[check.label] = (check.required || seenBefore) ? 'MISSING' : 'NO VISTO';
  }
  return out;
}

// Cuenta solo OK y MISSING (N/V, NO VISTO y "—" no penalizan).
function ga4ScoreOf(ga4Tags) {
  let ok = 0, counted = 0;
  for (const check of GA4_CHECKS) {
    const v = ga4Tags ? ga4Tags[check.label] : undefined;
    if (v === 'OK') { ok++; counted++; }
    else if (v === 'MISSING') counted++;
  }
  return { ok, total: counted, pct: counted > 0 ? Math.round((ok / counted) * 100) : 0 };
}

// ─────────────────────────────────────────
// GRÁFICO DE BARRAS
// ─────────────────────────────────────────
function generateChart(site, siteHistory) {
  if (siteHistory.length === 0) return '';
  const W = 700, H = 140, padBottom = 28, padTop = 10, barGap = 8;
  const barW = Math.min(48, (W - barGap * (siteHistory.length + 1)) / siteHistory.length);
  const usableH = H - padBottom - padTop;

  const bars = siteHistory.map((h, i) => {
    const sc = scoreOf(site, h.tags);
    const x = barGap + i * (barW + barGap);
    const barH = (sc.pct / 100) * usableH;
    const y = padTop + (usableH - barH);
    const color = sc.pct >= 80 ? '#28a745' : sc.pct >= 50 ? '#fd7e14' : '#dc3545';
    const legacyMark = h.source === 'manual_legacy' ? `<text x="${x + barW / 2}" y="${y - 14}" font-size="8" fill="#aeaeb2" text-anchor="middle">hist.</text>` : '';
    return `
      <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(barH, 2)}" rx="4" fill="${color}" />
      <text x="${x + barW / 2}" y="${y - 4}" font-size="11" font-weight="600" fill="#1d1d1f" text-anchor="middle">${sc.pct}%</text>
      ${legacyMark}
      <text x="${x + barW / 2}" y="${H - 8}" font-size="9" fill="#6e6e73" text-anchor="middle">${h.date.slice(5)}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" xmlns="http://www.w3.org/2000/svg" style="max-width:${W}px">
    <line x1="0" y1="${padTop + usableH}" x2="${W}" y2="${padTop + usableH}" stroke="#e5e5ea" stroke-width="1" />
    ${bars}
  </svg>`;
}

// ─────────────────────────────────────────
// HTML
// ─────────────────────────────────────────
// Render del bloque de colecciones descubiertas del último día
function renderCollections(lastEntry) {
  const coll = lastEntry && lastEntry.collections;
  if (!coll) {
    return `<div class="coll-block"><div class="coll-title">Colecciones de Home</div>
      <div class="coll-empty">Sin datos de colecciones (versión previa del monitor).</div></div>`;
  }
  if (!coll.measured || coll.measured.length === 0) {
    return `<div class="coll-block"><div class="coll-title">Colecciones de Home</div>
      <div class="coll-empty">0 colecciones descubiertas en la home ese día (N/V — no penaliza el score). Revisar patrón de link o layout de home.</div></div>`;
  }
  const rows = coll.measured.map(c => {
    const cls = c.error ? 'err' : c.pct === 100 ? 'ok' : c.pct >= 50 ? 'warn' : 'err';
    const missing = c.tags ? Object.entries(c.tags).filter(([, v]) => v === 'MISSING').map(([k]) => k) : [];
    const detail = c.error ? `error: ${c.error}` : (missing.length ? `faltan: ${missing.join(', ')}` : 'todos OK');
    return `<tr>
      <td class="coll-url" title="${c.url}">${c.url.replace(/^https?:\/\//, '').slice(0, 60)}…</td>
      <td class="coll-pct ${cls}">${c.error ? 'ERR' : c.pct + '%'}</td>
      <td class="coll-detail">${detail}</td>
    </tr>`;
  }).join('');
  const summary = coll.summaryPct !== null ? `${coll.summaryPct}% con todos los tags OK` : 'N/V';
  return `<div class="coll-block">
    <div class="coll-title">Colecciones de Home <span class="coll-summary">${coll.discovered} descubiertas · ${summary}</span></div>
    <table class="coll-table"><tbody>${rows}</tbody></table>
    <div class="coll-note">Descubrimiento dinámico: las colecciones cambian día a día. Se mide "¿el tag de Browse está presente en las colecciones vivas de hoy?", no una promo puntual trazable.</div>
  </div>`;
}

// ─────────────────────────────────────────
// HTML — bloque GA4 por banner (mismo formato que el bloque de Constructor:
// barras por día, tabla con últimos 10 días, botón "Ver todos", badge de nuevos MISSING)
// ─────────────────────────────────────────
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const GA4_PAGE_NAMES = { home: 'Home', search: 'Búsqueda', plp: 'Categoría', pdp: 'PDP' };

function ga4Chart(withGa4) {
  const W = 700, H = 140, padBottom = 28, padTop = 18, barGap = 8;   // padTop 18: que el 100% no quede cortado arriba
  const n = withGa4.length;
  const barW = Math.min(48, (W - barGap * (n + 1)) / n);
  const usableH = H - padBottom - padTop;
  const bars = withGa4.map((h, i) => {
    const sc = ga4ScoreOf(h.ga4.tags);
    const x = barGap + i * (barW + barGap);
    const barH = (sc.pct / 100) * usableH;
    const y = padTop + (usableH - barH);
    const color = sc.total === 0 ? '#c7c7cc' : sc.pct >= 80 ? '#28a745' : sc.pct >= 50 ? '#fd7e14' : '#dc3545';
    const label = sc.total ? `${sc.pct}%` : '—';
    return `
      <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(barH, 2)}" rx="4" fill="${color}" />
      <text x="${x + barW / 2}" y="${y - 4}" font-size="11" font-weight="600" fill="#1d1d1f" text-anchor="middle">${label}</text>
      <text x="${x + barW / 2}" y="${H - 8}" font-size="9" fill="#6e6e73" text-anchor="middle">${h.date.slice(5)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" xmlns="http://www.w3.org/2000/svg" style="max-width:${W}px">
    <line x1="0" y1="${padTop + usableH}" x2="${W}" y2="${padTop + usableH}" stroke="#e5e5ea" stroke-width="1" />
    ${bars}
  </svg>`;
}

function renderGa4(site, fullHistory) {
  if (!isGa4Enabled(site)) {
    return `<div class="ga4-block"><div class="coll-title">GA4</div>
      <div class="ga4-off">Todavía no activado para este banner. Para sumarlo, copiar el bloque <code>ga4</code> de Jumbo en la configuración del sitio.</div></div>`;
  }
  const withGa4 = fullHistory.filter(h => h.ga4 && h.ga4.tags);
  if (withGa4.length === 0) {
    return `<div class="ga4-block"><div class="coll-title">GA4</div>
      <div class="ga4-off">Sin datos de GA4 todavía: aparecen desde la primera corrida de la v4.</div></div>`;
  }

  const WIN = 10;
  const total = withGa4.length;
  const hasMore = total > WIN;
  const win = withGa4.slice(-WIN);
  const last = withGa4[total - 1];
  const lastScore = ga4ScoreOf(last.ga4.tags);
  const scoreCls = (sc) => (sc.total === 0 ? 'neutral-score' : sc.pct >= 80 ? 'ok' : sc.pct >= 50 ? 'warn' : 'err');
  const sections = [...new Set(GA4_CHECKS.map(c => c.section))];

  function buildTable(list) {
    const headers = list.map(h => {
      const sc = ga4ScoreOf(h.ga4.tags);
      return `<th><div class="date-score ${scoreCls(sc)}">${sc.total ? sc.pct + '%' : '—'}</div><div class="date-label">${h.date}</div></th>`;
    }).join('');
    const rows = sections.map(section => {
      const trs = GA4_CHECKS.filter(c => c.section === section).map(check => {
        const cells = list.map(h => {
          const v = h.ga4.tags[check.label] || '—';
          let cls = v === 'OK' ? 'ok' : v === 'MISSING' ? 'err' : 'neutral';
          if (v === 'MISSING') {
            // Rojo fuerte solo si el día anterior (en el histórico completo) estaba OK
            const i = withGa4.indexOf(h);
            const prev = i > 0 ? withGa4[i - 1].ga4.tags[check.label] : undefined;
            if (prev === 'OK') cls += ' just-broke';
          }
          const why = h.ga4.reasons && h.ga4.reasons[check.label];
          return `<td class="${cls}"${why ? ` title="${escapeHtml(why)}"` : ''}>${v}${why && v !== 'OK' ? ' <span class="why">ⓘ</span>' : ''}</td>`;
        }).join('');
        const prov = check.required ? '' : ' <span class="prov-tag" title="Provisional: todavía no confirmado por el plan de medición">prov.</span>';
        return `<tr><td class="tag-label">${check.label}${prov}</td>${cells}</tr>`;
      }).join('');
      return `<tr class="section-header"><td colspan="${1 + list.length}">${section}</td></tr>${trs}`;
    }).join('');
    return { headers, rows };
  }
  const winT = buildTable(win);
  const fullT = buildTable(withGa4);
  const brokeCount = (winT.rows.match(/just-broke/g) || []).length;

  // "Lo que vio el robot": foto de la última corrida
  const m = last.ga4.meta || {};
  const seenRows = Object.entries(m.pages || {}).map(([pt, info]) => {
    const evs = Object.entries(info.events || {}).map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ''}`).join(', ') || '—';
    const dl = Object.entries(info.dataLayer || {}).filter(([k]) => !k.startsWith('gtm.'))
      .map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ''}`).join(', ') || '—';
    return `<tr>
      <td class="coll-detail"><strong>${GA4_PAGE_NAMES[pt] || pt}</strong></td>
      <td class="coll-detail">${info.loaded ? `${info.hits} evento${info.hits === 1 ? '' : 's'}` : 'no cargó'}</td>
      <td class="coll-detail ga4-list">${escapeHtml(evs)}</td>
      <td class="coll-detail ga4-list">${escapeHtml(dl)}</td>
      <td class="coll-detail">${escapeHtml(info.consent || '—')}</td>
    </tr>`;
  }).join('');
  const warnIds = (m.unexpectedIds || []).length
    ? `<div class="coll-empty">IDs de GA4 que no estaban en la lista esperada: ${escapeHtml(m.unexpectedIds.join(', '))}. Revisar si es una propiedad nueva o un tag duplicado.</div>` : '';
  const noConsent = m.consentAction ? `aceptado con ${escapeHtml(m.consentAction)}` : 'no apareció banner (o no se encontró el botón)';

  return `<div class="ga4-block">
    <div class="ga4-head">
      <div class="coll-title">GA4 <span class="coll-summary">${total} corrida${total > 1 ? 's' : ''} con GA4</span></div>
      <div class="ga4-score ${scoreCls(lastScore)}" title="OK sobre (OK + MISSING); N/V y NO VISTO no cuentan">GA4 ${lastScore.total ? lastScore.pct + '%' : '—'}</div>
    </div>
    <div class="chart-wrap">${ga4Chart(withGa4)}</div>
    <div class="table-controls">
      <span class="window-info">Mostrando ${hasMore ? `últimos ${WIN}` : total} de ${total} días${brokeCount ? ` · <span class="broke-badge">${brokeCount} nuevo${brokeCount > 1 ? 's' : ''} MISSING</span>` : ''}</span>
      ${hasMore ? `<button class="toggle-window" data-scope="ga4-${site.key}" data-expanded="false">Ver todos (${total})</button>` : ''}
    </div>
    <div class="table-scroll" id="ga4-${site.key}">
      <table class="event-table" data-view="window">
        <thead><tr><th class="sticky-col">Evento</th>${winT.headers}</tr></thead>
        <tbody>${winT.rows}</tbody>
      </table>
      <table class="event-table" data-view="full" style="display:none">
        <thead><tr><th class="sticky-col">Evento</th>${fullT.headers}</tr></thead>
        <tbody>${fullT.rows}</tbody>
      </table>
    </div>
    <div class="ga4-meta">Lo que vio el robot el ${escapeHtml(last.date)} · IDs: <strong>${escapeHtml((m.ids || []).join(', ') || '—')}</strong> · destino: ${escapeHtml((m.hosts || []).join(', ') || '—')} · cookies: ${noConsent} · <strong>${m.blocked || 0} envíos capturados y bloqueados</strong> por el robot</div>
    ${warnIds}
    <div class="table-scroll"><table class="coll-table ga4-seen">
      <thead><tr><th>Página</th><th>Envíos a GA4</th><th>Eventos que llegaron a GA4</th><th>dataLayer (front / GTM)</th><th>Consentimiento</th></tr></thead>
      <tbody>${seenRows}</tbody>
    </table></div>
    <div class="coll-note">Cómo leerlo: si un evento está en el dataLayer pero no llega a GA4, revisar GTM (Analítica). Si tampoco está en el dataLayer, revisar el front (Desarrollo). Pasá el mouse por ⓘ para ver el motivo de un N/V o MISSING.</div>
  </div>`;
}

function generateHtml(history) {
  const sections = [...new Set(TAG_CHECKS.map(t => t.section))];

  const siteCards = SITES.map(site => {
    const fullHistory = history[site.key] || [];
    const last = fullHistory[fullHistory.length - 1];
    const lastScore = last ? scoreOf(site, last.tags) : { pct: 0 };

    // Ventana por defecto: últimos DEFAULT_WINDOW días. El toggle "ver todos" expande.
    // Guardo el histórico completo en data-* para que el JS lo reconstruya sin recalcular.
    const DEFAULT_WINDOW = 10;
    const totalRuns = fullHistory.length;

    // Helper: dado un subconjunto de historia, arma headers + filas.
    // prevValueOf: para detectar transición → MISSING necesito el valor del día
    // INMEDIATAMENTE anterior en el histórico COMPLETO (no en la ventana recortada),
    // así el primer día visible también sabe si venía de OK.
    function buildTable(windowHistory) {
      const dateHeaders = windowHistory.map(h => {
        const sc = scoreOf(site, h.tags);
        const legacyTag = h.source === 'manual_legacy' ? '<span class="legacy-tag" title="Carga manual histórica">hist.</span>' : '';
        return `<th><div class="date-score ${sc.pct >= 80 ? 'ok' : sc.pct >= 50 ? 'warn' : 'err'}">${sc.pct}%</div><div class="date-label">${h.date}${legacyTag}</div></th>`;
      }).join('');

      const sectionRows = sections.map(section => {
        const tagsInSection = TAG_CHECKS.filter(t => t.section === section);
        const rows = tagsInSection.map(tag => {
          const naForBanner = typeof tag.applies === 'function' && !tag.applies(site);
          const cells = windowHistory.map(h => {
            const v = naForBanner ? 'N/A' : (h.tags[tag.label] || '—');
            let cls = v === 'OK' ? 'ok' : v === 'MISSING' ? 'err' : 'neutral';

            // Resaltado SOLO en transición a MISSING: el valor del día anterior
            // (en el histórico completo) era distinto de MISSING y hoy es MISSING.
            if (!naForBanner && v === 'MISSING') {
              const idxFull = fullHistory.indexOf(h);
              const prev = idxFull > 0 ? fullHistory[idxFull - 1] : null;
              const prevV = prev ? (prev.tags[tag.label] || '—') : '—';
              if (prevV !== 'MISSING' && prevV !== '—') {
                cls += ' just-broke';
              }
            }
            return `<td class="${cls}">${v}</td>`;
          }).join('');
          return `<tr><td class="tag-label">${tag.label}</td>${cells}</tr>`;
        }).join('');
        return `<tr class="section-header"><td colspan="${1 + windowHistory.length}">${section}</td></tr>${rows}`;
      }).join('');

      return { dateHeaders, sectionRows };
    }

    const windowHistory = fullHistory.slice(-DEFAULT_WINDOW);
    const fullTable = buildTable(fullHistory);
    const windowTable = buildTable(windowHistory);
    const hasMore = totalRuns > DEFAULT_WINDOW;

    // Cuenta cuántas transiciones a MISSING hay en la ventana visible (para el badge)
    const brokeCount = (windowTable.sectionRows.match(/just-broke/g) || []).length;

    return `
    <div class="site-card" id="site-${site.key}">
      <div class="site-header">
        <div>
          <div class="site-name">${site.name}${site.sisa ? ' <span class="sisa-tag" title="Verificar que corresponde a SisaCL en logs de Constructor">SISA?</span>' : ''}</div>
          <div class="site-meta">${totalRuns} ejecuciones · Recs: ${site.hasRecommendations ? 'sí' : 'N/A'} · variation-id: ${site.usesVariationDedup ? 'N/A (dedup)' : 'esencial'}</div>
        </div>
        <div class="site-score ${lastScore.pct >= 80 ? 'ok' : lastScore.pct >= 50 ? 'warn' : 'err'}">${lastScore.pct}%</div>
      </div>
      <div class="chart-wrap">${generateChart(site, fullHistory)}</div>
      <div class="table-controls">
        <span class="window-info">Mostrando ${hasMore ? `últimos ${DEFAULT_WINDOW}` : `${totalRuns}`} de ${totalRuns} días${brokeCount > 0 ? ` · <span class="broke-badge">${brokeCount} nuevo${brokeCount > 1 ? 's' : ''} MISSING</span>` : ''}</span>
        ${hasMore ? `<button class="toggle-window" data-scope="ctor-${site.key}" data-expanded="false">Ver todos (${totalRuns})</button>` : ''}
      </div>
      <div class="table-scroll" id="ctor-${site.key}">
        <table class="event-table" data-view="window">
          <thead><tr><th class="sticky-col">Tag</th>${windowTable.dateHeaders}</tr></thead>
          <tbody>${windowTable.sectionRows}</tbody>
        </table>
        <table class="event-table" data-view="full" style="display:none">
          <thead><tr><th class="sticky-col">Tag</th>${fullTable.dateHeaders}</tr></thead>
          <tbody>${fullTable.sectionRows}</tbody>
        </table>
      </div>
      ${renderCollections(last)}
      ${renderGa4(site, fullHistory)}
    </div>`;
  }).join('');

  const tabs = SITES.map((s, i) => `<button class="tab-btn ${i === 0 ? 'active' : ''}" data-target="site-${s.key}">${s.name}</button>`).join('');
  const date = new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago' });

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Marcajes Constructor.io + GA4 — Historial · Cencosud Chile</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f5f7;color:#1d1d1f;padding:2rem}
  h1{font-size:20px;font-weight:600;margin-bottom:4px}
  .subtitle{font-size:13px;color:#6e6e73;margin-bottom:1rem}
  .disclaimer{background:#fff3cd;border:1px solid #ffe69c;color:#856404;font-size:12px;padding:10px 14px;border-radius:8px;margin-bottom:1.25rem}
  .tabs{display:flex;gap:8px;margin-bottom:1.5rem;flex-wrap:wrap}
  .tab-btn{background:#fff;border:1px solid #e5e5ea;color:#1d1d1f;padding:8px 16px;border-radius:99px;cursor:pointer;font-size:13px;font-weight:500}
  .tab-btn.active{background:#1d1d1f;color:#fff;border-color:#1d1d1f}
  .site-card{display:none;background:#fff;border-radius:12px;border:1px solid #e5e5ea;padding:1.25rem;margin-bottom:1rem}
  .site-card.active{display:block}
  .site-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:14px}
  .site-name{font-size:16px;font-weight:600}
  .site-meta{font-size:12px;color:#6e6e73;margin-top:2px}
  .sisa-tag{display:inline-block;background:#ffe69c;color:#856404;font-size:9px;padding:1px 5px;border-radius:4px;vertical-align:middle}
  .site-score{font-size:20px;font-weight:700;padding:6px 14px;border-radius:8px}
  .site-score.ok{background:#d4edda;color:#155724}
  .site-score.warn{background:#fff3cd;color:#856404}
  .site-score.err{background:#f8d7da;color:#721c24}
  .chart-wrap{margin-bottom:1.25rem}
  .table-controls{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:12px;flex-wrap:wrap}
  .window-info{font-size:12px;color:#6e6e73}
  .broke-badge{background:#f8d7da;color:#721c24;font-weight:600;padding:2px 8px;border-radius:99px;font-size:11px}
  .toggle-window{background:#fff;border:1px solid #d2d2d7;color:#1d1d1f;padding:5px 12px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:500}
  .toggle-window:hover{background:#f5f5f7}
  .table-scroll{overflow-x:auto;border:1px solid #e5e5ea;border-radius:8px;-webkit-overflow-scrolling:touch}
  .table-scroll::-webkit-scrollbar{height:10px}
  .table-scroll::-webkit-scrollbar-thumb{background:#c7c7cc;border-radius:5px}
  .table-scroll::-webkit-scrollbar-track{background:#f5f5f7}
  .event-table{width:auto;min-width:100%;border-collapse:separate;border-spacing:0;font-size:12px}
  .event-table th{text-align:left;padding:6px 10px;border-bottom:1px solid #e5e5ea;vertical-align:bottom;background:#fff;white-space:nowrap}
  .event-table td{padding:7px 10px;border-bottom:1px solid #f5f5f7;vertical-align:middle;white-space:nowrap}
  .sticky-col{position:sticky;left:0;z-index:2;background:#fff;box-shadow:1px 0 0 #e5e5ea}
  .tag-label{position:sticky;left:0;z-index:1;background:#fff;box-shadow:1px 0 0 #f0f0f0;font-family:monospace;font-size:11px;color:#1d1d1f}
  .section-header td{position:sticky;left:0;font-size:11px;font-weight:600;color:#6e6e73;text-transform:uppercase;letter-spacing:.05em;background:#f5f5f7;padding:6px 10px}
  td.ok{color:#155724;font-weight:500}
  td.err{color:#721c24;font-weight:500}
  td.neutral{color:#aeaeb2}
  td.just-broke{background:#f8d7da;box-shadow:inset 0 0 0 2px #dc3545;font-weight:700;border-radius:3px}
  .date-score{font-size:13px;font-weight:700;border-radius:6px;padding:2px 8px;display:inline-block}
  .date-score.ok{background:#d4edda;color:#155724}
  .date-score.warn{background:#fff3cd;color:#856404}
  .date-score.err{background:#f8d7da;color:#721c24}
  .date-label{font-size:10px;color:#6e6e73;margin-top:2px;font-weight:400}
  .legacy-tag{display:inline-block;background:#e2e3e5;color:#41464b;font-size:9px;padding:1px 5px;border-radius:4px;margin-left:4px;text-transform:uppercase}
  .footer{font-size:11px;color:#aeaeb2;margin-top:1rem}
  .legend{font-size:11px;color:#6e6e73;margin-bottom:1rem}
  .coll-block{margin-top:1.5rem;border-top:1px solid #e5e5ea;padding-top:1rem}
  .coll-title{font-size:13px;font-weight:600;color:#1d1d1f;margin-bottom:8px}
  .coll-summary{font-size:11px;font-weight:400;color:#6e6e73;margin-left:6px}
  .coll-empty{font-size:12px;color:#856404;background:#fff3cd;border:1px solid #ffe69c;padding:8px 12px;border-radius:6px}
  .coll-table{width:100%;border-collapse:collapse;font-size:11px}
  .coll-table td{padding:6px 10px;border-bottom:1px solid #f5f5f7;vertical-align:middle}
  .coll-url{font-family:monospace;color:#6e6e73;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .coll-pct{font-weight:700;text-align:center;width:52px;border-radius:6px}
  .coll-pct.ok{color:#155724}
  .coll-pct.warn{color:#856404}
  .coll-pct.err{color:#721c24}
  .coll-detail{color:#6e6e73}
  .coll-note{font-size:10px;color:#aeaeb2;margin-top:8px;font-style:italic}
  .ga4-block{margin-top:1.5rem;border-top:1px solid #e5e5ea;padding-top:1rem}
  .ga4-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px}
  .ga4-head .coll-title{margin-bottom:0}
  .ga4-score{font-size:15px;font-weight:700;padding:4px 12px;border-radius:8px}
  .ga4-score.ok{background:#d4edda;color:#155724}
  .ga4-score.warn{background:#fff3cd;color:#856404}
  .ga4-score.err{background:#f8d7da;color:#721c24}
  .ga4-score.neutral-score,.date-score.neutral-score{background:#f5f5f7;color:#6e6e73}
  .ga4-off{font-size:12px;color:#6e6e73;background:#f5f5f7;border:1px solid #e5e5ea;padding:8px 12px;border-radius:6px}
  .ga4-off code{font-size:11px}
  .prov-tag{display:inline-block;background:#e2e3e5;color:#41464b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:9px;padding:1px 5px;border-radius:4px;margin-left:4px}
  .why{color:#aeaeb2;font-size:10px;cursor:help}
  .ga4-meta{font-size:12px;color:#6e6e73;margin:14px 0 8px;line-height:1.5}
  .ga4-seen th{text-align:left;font-size:11px;font-weight:600;color:#6e6e73;padding:6px 10px;border-bottom:1px solid #e5e5ea;white-space:nowrap}
  .ga4-list{white-space:normal;min-width:180px;max-width:360px;font-family:monospace;font-size:11px}
</style>
</head>
<body>
<h1>Marcajes Constructor.io + GA4 — Historial de Monitoreo · Cencosud Chile</h1>
<div class="subtitle">Última actualización: <strong>${date}</strong> · Automatizado vía GitHub Actions (cron diario)</div>
<div class="disclaimer">⚠️ Este monitor valida <strong>presencia</strong> de atributos en el DOM, no la <strong>exactitud</strong> del dato (que el valor coincida con el catálogo). Constructor mantiene alertas propias para problemas no cubiertos aquí. Verde ≠ garantía de tracking correcto.<br>GA4: el robot lee cada envío a GA4 y lo <strong>bloquea antes de que salga</strong>, así no suma visitas falsas a los datos reales. Se valida que el evento llegue con sus parámetros clave, no que los valores sean correctos.</div>
<div class="legend">OK · MISSING (rojo) · N/A no aplica a este banner (dedup de variaciones / sin recomendaciones / sin add_to_cart) · N/V no verificable por scraping pasivo · NO VISTO (GA4) el evento nunca apareció todavía: no cuenta como error hasta que esté en el plan de medición o haya aparecido al menos una vez · — sin dato</div>
<div class="tabs">${tabs}</div>
${siteCards}
<div class="footer">Generado automáticamente · Cencosud Chile · Constructor.io + GA4 tag monitoring · v4</div>
<script>
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.site-card').forEach(s => s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.target).classList.add('active');
    });
  });
  document.querySelector('.site-card').classList.add('active');

  // Toggle ventana de días: alterna entre tabla recortada (últimos N) y completa
  document.querySelectorAll('.toggle-window').forEach(btn => {
    btn.addEventListener('click', () => {
      const card = document.getElementById(btn.dataset.scope);
      const windowT = card.querySelector('table[data-view="window"]');
      const fullT = card.querySelector('table[data-view="full"]');
      const expanded = btn.dataset.expanded === 'true';
      if (expanded) {
        windowT.style.display = '';
        fullT.style.display = 'none';
        btn.dataset.expanded = 'false';
        btn.textContent = btn.textContent.replace('Ver menos', 'Ver todos');
      } else {
        windowT.style.display = 'none';
        fullT.style.display = '';
        btn.dataset.expanded = 'true';
        btn.textContent = 'Ver menos (últimos 10)';
      }
    });
  });
</script>
</body>
</html>`;
}

// ─────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────
async function main() {
  console.log('🚀 Monitor de marcajes v4 (Constructor.io + GA4) arrancando...');
  const browser = await chromium.launch({ headless: true });
  const history = loadHistory();
  const today = todayStr();

  for (const site of SITES) {
    const { results: tagResults, collections, ga4 } = await checkSite(browser, site);
    if (!history[site.key]) history[site.key] = [];
    history[site.key] = history[site.key].filter(h => h.date !== today);
    const entry = {
      date: today,
      source: 'automated',
      tags: tagResults,
      collections,   // { measured:[{url,tags,pct}], summaryPct, discovered }
    };
    // GA4: NOT_FOUND se resuelve contra el histórico (MISSING o NO VISTO)
    if (ga4) entry.ga4 = { ...ga4, tags: resolveGa4(ga4.tags, history[site.key]) };
    history[site.key].push(entry);
    history[site.key].sort((a, b) => a.date.localeCompare(b.date));
    if (history[site.key].length > MAX_HISTORY_PER_SITE) {
      history[site.key] = history[site.key].slice(-MAX_HISTORY_PER_SITE);
    }
    const score = scoreOf(site, tagResults);
    const collInfo = collections.summaryPct !== null
      ? `${collections.summaryPct}% colecciones OK (${collections.discovered} descubiertas)`
      : `colecciones: N/V (0 descubiertas)`;
    console.log(`  📊 ${site.name}: ${score.ok}/${score.total} tags OK (${score.pct}%) · ${collInfo}`);
    if (entry.ga4) {
      const g = ga4ScoreOf(entry.ga4.tags);
      console.log(`  📡 ${site.name} GA4: ${g.ok}/${g.total} checks OK (${g.pct}%)`);
    }
  }

  await browser.close();
  saveHistory(history);
  fs.writeFileSync(OUTPUT_HTML, generateHtml(history));
  console.log('\n✅ index.html y data/history.json actualizados.');
}

main().catch(err => {
  console.error('❌ Error fatal:', err);
  process.exit(1);
});
