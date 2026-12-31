export function probe(id: string) {
  const win = window as any;
  win.oiComputerCleanup?.();
  const controller = new AbortController();
  win.oiComputerCleanup = () => controller.abort();
  let x = -1,
    y = -1,
    last = 0,
    path = location.pathname;
  // Page text on one line. Text over the limit ends at a word and in an
  // ellipsis, so a reader can tell it was cut.
  const squash = (s: string | null | undefined, max = 80) => {
    const text = (s ?? "").replace(/\s+/g, " ").trim();
    if (text.length <= max) return text;
    const head = text.slice(0, max - 1);
    const space = head.lastIndexOf(" ");
    return (space > max / 2 ? head.slice(0, space) : head) + "…";
  };
  // closest() and elementFromPoint() stop at shadow roots. These do not.
  const up = (n: Element | null | undefined, selector: string) => {
    for (let e = n; e;) {
      const hit = e.closest(selector);
      if (hit) return hit;
      const root = e.getRootNode();
      e = root instanceof ShadowRoot ? root.host : null;
    }
    return null;
  };
  const above = (n: Element) => {
    const root = n.getRootNode();
    return n.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  };
  const at = (x: number, y: number) => {
    let e = document.elementFromPoint(x, y);
    for (let depth = 0; e?.shadowRoot && depth < 8; depth++) {
      const inner = e.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === e || !e.shadowRoot.contains(inner)) break;
      e = inner;
    }
    return e;
  };
  // Page text only. Typed and editable content never leaves the page.
  const hidden =
    "input,textarea,select,[contenteditable]:not([contenteditable=false]),script,style,noscript";
  const excerpt = (n: Element, max = 80) => {
    const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    let text = "";
    while (text.length < max * 2 && walker.nextNode()) {
      const node = walker.currentNode;
      if (!up(node.parentElement, hidden)) text += " " + node.nodeValue;
    }
    return squash(text, max);
  };
  const headings = "legend,h1,h2,h3,[role=heading]";
  // A heading names the nearest region around it and nothing further out.
  // The heading of the first card is not the name of the list of cards.
  const regions =
    "main,nav,aside,section,article,form,dialog,table,fieldset,li,[data-testid]";
  const heading = (n: Element) => {
    for (const h of n.querySelectorAll(headings)) {
      const region = h.parentElement?.closest(regions);
      if (!region || region === n || !n.contains(region)) return h;
    }
    return null;
  };
  const explicit = (n: Element) => {
    const root = n.getRootNode();
    const referenced =
      "getElementById" in root
        ? (n.getAttribute("aria-labelledby") ?? "")
            .split(/\s+/)
            .filter(Boolean)
            .map((id) => (root as Document).getElementById(id))
            .map((e) => (e ? excerpt(e) : ""))
            .join(" ")
        : "";
    const labels = (n as HTMLInputElement).labels;
    return squash(
      n.getAttribute("aria-label") ||
        referenced ||
        (labels?.[0] && excerpt(labels[0])) ||
        n.getAttribute("alt") ||
        n.getAttribute("title") ||
        n.getAttribute("placeholder"),
    );
  };
  const naming = (n: Element) => {
    const own = heading(n);
    return (
      explicit(n) ||
      (own && excerpt(own)) ||
      (n.querySelector(headings) ? "" : excerpt(n))
    );
  };
  // Generated ids and class names change between builds and match no source.
  const generated = (s: string) =>
    s.length > 40 ||
    !/^[a-z][\w-]*$/i.test(s) ||
    /\d{4}/.test(s) ||
    s
      .split(/[-_]+/)
      .some(
        (part) => part.length > 4 && /\d/.test(part) && /[a-z]/i.test(part),
      );
  const landmarks =
    "main,nav,header,footer,aside,section,article,form,dialog,table,fieldset,[role],[data-testid],[id]";
  const trail = (n: Element) => {
    const steps: string[] = [];
    for (let e = above(n); e && steps.length < 3; e = above(e)) {
      if (["html", "body"].includes(e.localName)) break;
      if (!e.matches(landmarks) && !e.localName.includes("-")) continue;
      const test = e.getAttribute("data-testid");
      const own = heading(e);
      const name =
        squash(e.getAttribute("aria-label"), 40) ||
        (own ? excerpt(own, 40) : "");
      steps.unshift(
        e.localName +
          (test
            ? '[data-testid="' + test.slice(0, 40) + '"]'
            : e.id && !generated(e.id)
              ? "#" + e.id
              : "") +
          (name ? ' "' + name + '"' : ""),
      );
    }
    return steps;
  };
  const position = (n: Element, name: string) => {
    const peers = document.getElementsByTagName(n.localName);
    if (peers.length < 2 || peers.length > 300) return undefined;
    const alike = [...peers].filter(
      (p) =>
        p === n ||
        (p.getAttribute("role") === n.getAttribute("role") &&
          p.getAttribute("data-testid") === n.getAttribute("data-testid") &&
          naming(p) === name),
    );
    const index = alike.indexOf(n);
    return index >= 0 && alike.length > 1
      ? ([index + 1, alike.length] as [number, number])
      : undefined;
  };
  const link = (n: Element) => {
    const href = n.getAttribute("href");
    if (!href || !n.matches("a,area")) return undefined;
    try {
      const url = new URL(href, location.href);
      if (!/^https?:$/.test(url.protocol)) return undefined;
      return (
        (url.origin === location.origin ? "" : url.origin) + url.pathname
      ).slice(0, 120);
    } catch {
      return undefined;
    }
  };
  const describe = (n: Element) => {
    const name = naming(n);
    const card = up(n, "article,section,fieldset,li,[data-testid]");
    const own = card && heading(card);
    const role = n.getAttribute("role");
    const classes = [...n.classList].filter((c) => !generated(c)).slice(0, 6);
    const text = excerpt(n, 120);
    return {
      name,
      role: role || n.localName,
      tag: role ? n.localName : undefined,
      test: n.getAttribute("data-testid")?.slice(0, 80),
      section:
        squash(card?.getAttribute("aria-label")) ||
        (own && excerpt(own)) ||
        undefined,
      id: n.id && !generated(n.id) ? n.id : undefined,
      classes: classes.length ? classes : undefined,
      href: link(n),
      field: n.matches("input,select,textarea,button")
        ? n.getAttribute("name")?.slice(0, 80) || undefined
        : undefined,
      text: text && text !== name ? text : undefined,
      trail: trail(n),
      nth: position(n, name),
    };
  };
  // Describing an element reads its surroundings, so reuse it for a second.
  const known = new WeakMap<
    Element,
    { at: number; value: ReturnType<typeof describe> }
  >();
  const target = (n: Element | null | undefined, visual: boolean) => {
    if (!n || visual) return null;
    let entry = known.get(n);
    if (!entry || last - entry.at > 1000)
      known.set(n, (entry = { at: last, value: describe(n) }));
    return { ...entry.value, rect: n.getBoundingClientRect().toJSON() };
  };
  function sample(kind: string, e?: Event) {
    if (e instanceof MouseEvent) {
      x = e.clientX;
      y = e.clientY;
    }
    if (kind === "pointermove" && Date.now() - last < 60) return;
    last = Date.now();
    const el = at(x, y);
    const a =
      up(el, "button,a,[role]:not([role=tabpanel]),input,select,textarea") ||
      el;
    const card = up(a, "article,section,fieldset,li,[data-testid]");
    const visual = !!up(el, "iframe,canvas");
    chrome.runtime
      .sendMessage({
        id,
        event: {
          time: Date.now(),
          kind,
          x,
          y,
          w: innerWidth,
          h: innerHeight,
          page: location.pathname,
          visual,
          target: target(a, visual),
          parent: target(card, visual),
        },
      })
      .catch(() => controller.abort());
  }
  for (const type of [
    "pointermove",
    "pointerover",
    "click",
    "scroll",
    "resize",
    "pagehide",
  ])
    addEventListener(type, (e) => sample(type, e), {
      capture: true,
      passive: true,
      signal: controller.signal,
    });
  const timer = setInterval(() => {
    sample(path === location.pathname ? "tick" : "route");
    path = location.pathname;
  }, 150);
  controller.signal.addEventListener("abort", () => clearInterval(timer));
  sample("ready");
}
