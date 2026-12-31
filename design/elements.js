// Shared elements for the pages in this folder: <oi-logo>, <oi-spinner> and <oi-icon>.
// Plain script, no modules, so the pages open straight from disk.

// ---------- <oi-logo>. Path data comes from logo/oi-mark.svg (620 x 440).
const OI = {
  o: "M224.456 0.0230398C353.383 -1.69517 443.456 92.8796 443.456 220.023C443.456 352.569 360.247 440.023 224.456 440.023C91.5556 440.023 2.4987 347.399 0.0505707 220.126C-2.39781 92.835 84.2202 1.89217 224.456 0.0230398ZM270.134 121.67C254.119 116.128 242.078 116.564 226.274 121.194C205.815 127.187 196.795 151.366 200.205 172.41C203.297 191.496 203.957 212.734 202.487 234.014C200.477 263.11 220.02 292.221 249.064 289.575C256.328 288.913 263.566 287.904 271.111 286.552C291.44 282.912 307.318 266.473 309.323 245.918C312.794 210.333 307.846 181.636 295.901 148.49C291.495 136.263 282.416 125.92 270.134 121.67Z",
  oSolid: "M224.456 0.0230398C353.383 -1.69517 443.456 92.8796 443.456 220.023C443.456 352.569 360.247 440.023 224.456 440.023C91.5556 440.023 2.4987 347.399 0.0505707 220.126C-2.39781 92.835 84.2202 1.89217 224.456 0.0230398Z",
  stem: "M487.926 186.147C487.309 169.968 498.663 155.535 514.737 153.601C541.195 150.418 561.31 150.706 587.469 154.024C602.337 155.909 613.441 168.466 614.303 183.428C619.15 267.595 622.292 319.522 619.064 403.129C618.449 419.081 605.981 432.087 590.047 433.046C563.423 434.65 541.813 434.687 515.74 434.127C497.867 433.743 483.879 418.613 484.705 400.756C488.448 319.842 491.006 266.956 487.926 186.147Z",
  dot: "M479.594 50.1988C479.129 35.2494 489.586 22.1678 504.288 19.4193C533.603 13.939 556.578 12.6114 587.49 18.9153C598.883 21.2387 607.835 30.2376 609.855 41.688C611.857 53.0383 612.838 65.1931 611.886 81.5538C610.882 98.7993 594.881 110.571 577.641 109.482C555.76 108.099 537.824 108.597 516.966 110.16C497.604 111.612 481.142 96.1029 480.555 76.6958C480.292 67.997 479.887 59.6128 479.594 50.1988Z",
  bean: "M58 0C96 0 119.7 38 119.7 100C119.7 149 101 171.7 60 171.7C22 171.7 11.5 153 11.5 86C11.5 19 22 0 58 0Z",
};
const colour = (name, fallback) => !name ? fallback : /^(#|var|rgb|currentColor)/.test(name) ? name : `var(--oi-${name})`;
const PATTERNS = {
  stripes: c => `width="44" height="44" patternTransform="rotate(-45)"><rect width="44" height="14" style="fill:${c}"/>`,
  dots: c => `width="44" height="76"><circle cx="11" cy="11" r="9" style="fill:${c}"/><circle cx="33" cy="49" r="9" style="fill:${c}"/>`,
  lines: c => `width="34" height="34"><rect y="12" width="34" height="10" style="fill:${c}"/>`,
  waves: c => `width="90" height="40"><path d="M-45 20Q-22.5 42 0 20T45 20T90 20T135 20" style="fill:none;stroke:${c};stroke-width:12"/>`,
  zigzag: c => `width="56" height="44"><path d="M-14 34L14 10L42 34L70 10" style="fill:none;stroke:${c};stroke-width:12"/>`,
  beans: c => `width="58" height="120"><path d="${OI.bean}" transform="translate(4 6) scale(.2)" style="fill:${c}"/><path d="${OI.bean}" transform="translate(33 66) scale(.2)" style="fill:${c}"/>`,
};
let oiUid = 0;
class OiLogo extends HTMLElement {
  static observedAttributes = ["variant", "color", "face", "depth", "pattern", "pattern-color", "i-pattern", "i-color"];
  connectedCallback() { this.render(); }
  attributeChangedCallback() { if (this.isConnected) this.render(); }
  render() {
    const a = n => this.getAttribute(n);
    const id = "oi" + (++oiUid);
    const variant = a("variant") || "flat";
    const depth = variant === "depth" ? Number(a("depth") || 28) : 0;
    const shift = depth ? Math.max(0, depth + 28 - 40) : 0;            // the i moves right to make room for the side
    const ink = "var(--oi-ink)";
    const face = colour(a("face") || a("color"), depth ? "var(--oi-green)" : "currentColor");
    const iFace = colour(a("i-color"), face);
    const oFill = variant === "recording" ? "var(--oi-red)" : face;
    const oPath = `<path d="${variant === "recording" ? OI.oSolid : OI.o}" fill-rule="evenodd" clip-rule="evenodd"/>`;
    const iPath = `<path d="${OI.stem}"/><path d="${OI.dot}"/>`;
    const outline = `fill:none;stroke:${ink};stroke-width:8;stroke-linejoin:round`;
    const pc = colour(a("pattern-color"), ink);
    let defs = "", oPattern = "", iPattern = "", side = "";
    const fill = (name, key) => {
      if (!PATTERNS[name]) return "";
      defs += `<pattern id="${id}${key}" patternUnits="userSpaceOnUse" ${PATTERNS[name](pc)}</pattern>`;
      return `<g style="fill:url(#${id}${key})">${key === "o" ? oPath : iPath}</g>`;
    };
    if (a("pattern")) oPattern = fill(a("pattern"), "o");
    if (a("i-pattern")) iPattern = fill(a("i-pattern"), "i");
    if (depth) {
      defs += `<g id="${id}s">${oPath}<g transform="translate(${shift})">${iPath}</g></g>`;
      for (let k = 2; k <= depth; k += 2) side += `<use href="#${id}s" transform="translate(${-k} ${k})"/>`;
      side = `<g style="fill:${ink};stroke:${ink};stroke-width:8;stroke-linejoin:round">${side}</g>`;
    }
    const pad = depth ? 6 : 1;
    const box = [-depth - pad, -pad, 620 + shift + depth + 2 * pad, 440 + depth + 2 * pad];
    const h = getComputedStyle(this).getPropertyValue("--h").trim();
    this.innerHTML = `<svg viewBox="${box.join(" ")}" role="img" aria-label="Oi"${h ? ` style="width:auto;height:${h}"` : ""}><defs>${defs}</defs>${side}
      <g style="fill:${oFill}">${oPath}</g>${oPattern}${depth ? `<g style="${outline}">${oPath}</g>` : ""}
      <g transform="translate(${shift})"><g style="fill:${iFace}">${iPath}</g>${iPattern}${depth ? `<g style="${outline}">${iPath}</g>` : ""}</g></svg>`;
  }
}
customElements.define("oi-logo", OiLogo);

// ---------- <oi-spinner>. The O with its hole turning. Size and colour come from CSS (.oi-spinner in components.css).
class OiSpinner extends HTMLElement {
  connectedCallback() {
    const id = "oi" + (++oiUid);
    this.classList.add("oi-spinner");
    this.setAttribute("role", "img");
    if (!this.hasAttribute("aria-label")) this.setAttribute("aria-label", "Working");
    this.innerHTML = `<svg viewBox="0 0 444 440"><mask id="${id}"><rect width="444" height="440" fill="#fff"/><path class="hole" d="${OI.o.slice(OI.oSolid.length)}" fill="#000"/></mask><path d="${OI.oSolid}" mask="url(#${id})"/></svg>`;
  }
}
customElements.define("oi-spinner", OiSpinner);

// ---------- <oi-icon name="check">. 20 px grid, 2 px round strokes. Add an icon by adding a line here.
const OI_ICONS = {
  check: `<path d="M4 10.5l4 4 8-9"/>`,
  x: `<path d="M5 5l10 10M15 5L5 15"/>`,
  plus: `<path d="M10 4v12M4 10h12"/>`,
  "chevron-down": `<path d="M5 8l5 5 5-5"/>`,
  "chevron-right": `<path d="M8 5l5 5-5 5"/>`,
  "chevron-left": `<path d="M12 5l-5 5 5 5"/>`,
  more: `<circle cx="4" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="16" cy="10" r="1"/>`,
  play: `<path d="M7 4.5v11l9-5.5z" fill="currentColor"/>`,
  pause: `<path d="M7 5v10M13 5v10" stroke-width="3"/>`,
  stop: `<rect x="5" y="5" width="10" height="10" rx="2" fill="currentColor"/>`,
  record: `<circle cx="10" cy="10" r="6" fill="currentColor"/>`,
  mic: `<rect x="7.5" y="3" width="5" height="9" rx="2.5"/><path d="M4.5 10a5.5 5.5 0 0 0 11 0M10 15.5V18"/>`,
  trash: `<path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6"/>`,
  copy: `<rect x="7" y="7" width="9" height="9" rx="2"/><path d="M13 7V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2"/>`,
  alert: `<path d="M10 3.5l7.5 13h-15zM10 8.5V12M10 14.5h.01"/>`,
  info: `<circle cx="10" cy="10" r="7"/><path d="M10 9.5V14M10 6.5h.01"/>`,
  help: `<circle cx="10" cy="10" r="7"/><path d="M8 8.2a2 2 0 1 1 3 1.7c-.7.4-1 .8-1 1.6M10 14.2h.01"/>`,
  search: `<circle cx="9" cy="9" r="5"/><path d="M13 13l4 4"/>`,
  send: `<path d="M4 10h11M11 5.5l4.5 4.5-4.5 4.5"/>`,
  target: `<circle cx="10" cy="10" r="5"/><path d="M10 2v3M10 15v3M2 10h3M15 10h3"/>`,
  replay: `<path d="M4.5 10a5.5 5.5 0 1 0 1.8-4.1M4.5 3.5v3.2h3.2"/>`,
  list: `<path d="M4 5h.01M8 5h8M4 10h.01M8 10h8M4 15h.01M8 15h8"/>`,
  sliders: `<path d="M3 6h4M11 6h6M3 14h8M15 14h2"/><circle cx="9" cy="6" r="2"/><circle cx="13" cy="14" r="2"/>`,
  external: `<path d="M8 5H5v10h10v-3M11 4h5v5M16 4l-7 7"/>`,
};
class OiIcon extends HTMLElement {
  static observedAttributes = ["name"];
  connectedCallback() { this.render(); }
  attributeChangedCallback() { if (this.isConnected) this.render(); }
  render() { this.innerHTML = `<svg class="oi-icon" viewBox="0 0 20 20" aria-hidden="true">${OI_ICONS[this.getAttribute("name")] || ""}</svg>`; }
}
customElements.define("oi-icon", OiIcon);
