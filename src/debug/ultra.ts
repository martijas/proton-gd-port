// ultra.html: every Ultra LDM design beside the frame it redraws, drawn live
// from the design files (dev only — Vite reloads the page when one changes).
// Columns per frame: the original, the design, and the design over the
// original at half strength. A red card is a design that would not draw or
// reaches outside its frame.

import { AtlasSet } from "../assets/atlas";
import { ULTRA_FAMILIES } from "../render/ultra/designs";
import { designMisfit, drawDesign, type PathContext } from "../render/ultra/draw";
import { type Design } from "../render/ultra/style";

const MAX = 110;
const SCROLL_KEY = "ultra-scroll";
const TOTAL_FRAMES = 520;

const out = document.getElementById("out") as HTMLElement;
const stats = document.getElementById("stats") as HTMLElement;
const bad = document.getElementById("bad") as HTMLElement;
const filter = document.getElementById("filter") as HTMLInputElement;
const tint = document.getElementById("tint") as HTMLInputElement;
const overlay = document.getElementById("overlay") as HTMLInputElement;

function remember<T extends HTMLInputElement>(el: T, key: string, prop: "value" | "checked"): void {
  try {
    const saved = sessionStorage.getItem(key);
    if (saved !== null) (el as unknown as Record<string, unknown>)[prop] = prop === "checked" ? saved === "1" : saved;
  } catch {
    /* storage may be unavailable */
  }
  el.addEventListener("input", () => {
    try {
      sessionStorage.setItem(key, prop === "checked" ? (el.checked ? "1" : "0") : el.value);
    } catch {
      /* ignore */
    }
    void render();
  });
}

let atlas: AtlasSet | null = null;
const crops = new Map<string, HTMLCanvasElement>();

async function original(name: string): Promise<HTMLCanvasElement | null> {
  const cached = crops.get(name);
  if (cached) return cached;
  const at = atlas?.frame(name);
  if (!atlas || !at) return null;
  const f = at.frame;
  const img = await atlas.image(at.atlasIndex);
  const c = document.createElement("canvas");
  c.width = f.w;
  c.height = f.h;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  if (f.r) {
    ctx.translate(0, f.h);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(img, f.x, f.y, f.h, f.w, 0, 0, f.h, f.w);
  } else ctx.drawImage(img, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  crops.set(name, c);
  return c;
}

function drawn(design: Design, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  drawDesign(ctx as unknown as PathContext, design, w, h);
  if (tint.checked) {
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = "#50c8ff";
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(drawnPlain(design, w, h), 0, 0);
  }
  return c;
}

function drawnPlain(design: Design, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  drawDesign(c.getContext("2d") as unknown as PathContext, design, w, h);
  return c;
}

function view(src: HTMLCanvasElement, cls: string, scale: number, under?: HTMLCanvasElement | null): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.className = cls;
  c.width = Math.max(1, Math.round(src.width * scale));
  c.height = Math.max(1, Math.round(src.height * scale));
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  if (under) ctx.drawImage(under, 0, 0, c.width, c.height);
  ctx.globalAlpha = under ? 0.55 : 1;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

let rendering = 0;
async function render(): Promise<void> {
  const run = ++rendering;
  const q = filter.value.trim().toLowerCase();
  const frag = document.createDocumentFragment();
  let designs = 0;
  let empty = 0;
  const problems: string[] = [];
  for (const [family, set] of ULTRA_FAMILIES) {
    const names = Object.keys(set);
    designs += names.length;
    empty += names.filter((n) => set[n].length === 0).length;
    const shown = names.filter((n) => !q || family.includes(q) || n.toLowerCase().includes(q));
    if (!shown.length) continue;
    const section = document.createElement("section");
    section.innerHTML = `<h2>${family} <small>${names.length} frame${names.length === 1 ? "" : "s"}</small></h2>`;
    const grid = document.createElement("div");
    grid.className = "grid";
    for (const name of shown) {
      const card = document.createElement("div");
      card.className = "card";
      const orig = await original(name);
      if (run !== rendering) return;
      const row = document.createElement("div");
      row.className = "row";
      let msg = "";
      if (!orig) msg = "not in the atlas";
      else {
        const scale = Math.min(MAX / orig.width, MAX / orig.height, 2);
        row.append(view(orig, "orig", scale));
        try {
          const d = drawn(set[name], orig.width, orig.height);
          row.append(view(d, "", scale));
          if (overlay.checked) row.append(view(d, "", scale, orig));
          const at = atlas?.frame(name);
          const misfit = at ? designMisfit(set[name], at.frame) : null;
          if (misfit) msg = misfit;
        } catch (e) {
          msg = (e as Error).message;
        }
      }
      card.append(row);
      const label = document.createElement("div");
      label.className = "name";
      label.title = name;
      label.textContent = `${name}${orig ? `  ${orig.width}×${orig.height}` : ""}`;
      card.append(label);
      if (msg) {
        card.classList.add("err");
        const m = document.createElement("div");
        m.className = "msg";
        m.textContent = msg;
        card.append(m);
        problems.push(name);
      }
      grid.append(card);
    }
    section.append(grid);
    frag.append(section);
  }
  if (run !== rendering) return;
  out.replaceChildren(frag);
  stats.innerHTML = `<b>${designs}</b> / ${TOTAL_FRAMES} frames designed in ${ULTRA_FAMILIES.length} families (${empty} left empty on purpose)`;
  bad.textContent = problems.length ? `${problems.length} with problems` : "";
}

async function main(): Promise<void> {
  remember(filter, "ultra-filter", "value");
  remember(tint, "ultra-tint", "checked");
  remember(overlay, "ultra-overlay", "checked");
  atlas = await AtlasSet.load("uhd");
  await render();
  try {
    const y = Number(sessionStorage.getItem(SCROLL_KEY));
    if (y) window.scrollTo(0, y);
  } catch {
    /* ignore */
  }
  addEventListener("beforeunload", () => {
    try {
      sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
    } catch {
      /* ignore */
    }
  });
}

main().catch((e: unknown) => {
  stats.textContent = `could not load: ${(e as Error).message}`;
});
