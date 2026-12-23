// The WebGL2 context and the canvas it draws into.
//
// The context is asked for no alpha, no depth, no stencil and no multisampling:
// the renderer sorts everything on the CPU and draws back to front, so a depth
// buffer would only cost bandwidth, and an opaque drawing buffer lets the
// browser skip compositing the page behind it.

/**
 * The browser would not give the game WebGL2: its graphics acceleration is
 * off, blocklisted, or the graphics driver is broken (on Linux, a driver
 * updated without a restart does it). The page says so rather than that the
 * game failed (main.ts).
 */
export class NoGraphicsError extends Error {
  constructor() {
    super("This browser cannot open WebGL2.");
    this.name = "NoGraphicsError";
  }
}

export interface GlSize {
  /** Drawing-buffer size in device pixels. */
  width: number;
  height: number;
  /** CSS pixels, which is what pointer events speak. */
  cssWidth: number;
  cssHeight: number;
  dpr: number;
}

export class GlContext {
  readonly gl: WebGL2RenderingContext;
  private lost = false;
  private size: GlSize = { width: 1, height: 1, cssWidth: 1, cssHeight: 1, dpr: 1 };
  /**
   * Whether the canvas's CSS size may have changed since `resize` last
   * measured it. Measuring is a layout query, and one that forces a layout
   * whenever the page has changed, so a frame where nothing could have moved
   * skips it. A window resize, a change of device pixel ratio (zoom, another
   * screen) and any change to the canvas's own box all set it; the window
   * event lands before the frame that follows it is drawn.
   */
  private dirty = true;
  /** Raised when the driver takes the context away; the caller has to rebuild. */
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new NoGraphicsError();
    this.gl = gl;

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
      this.onLost?.();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.lost = false;
      this.onRestored?.();
    });

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    // Premultiplied "over". The batcher writes an alpha of zero for an additive
    // sprite, which turns the same equation into "add", so ordinary drawing
    // never changes it. The screen-effect band (render/post.ts and
    // SpriteBatch.bandAlpha) changes it and puts it back. See spriteBatch.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.watchSize();
    this.resize();
  }

  /** Arms everything that can make `resize` measure again (`dirty`). */
  private watchSize(): void {
    const mark = () => {
      this.dirty = true;
    };
    window.addEventListener("resize", mark);
    const watchDpr = () => {
      const query = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      // A query for the ratio now fires once, when it stops matching; the
      // next one is for the ratio after that.
      query?.addEventListener("change", () => {
        mark();
        watchDpr();
      }, { once: true });
    };
    watchDpr();
    if (typeof ResizeObserver === "function") new ResizeObserver(mark).observe(this.canvas);
  }

  get isLost(): boolean {
    return this.lost || this.gl.isContextLost();
  }

  private renderer: string | null = null;

  /**
   * What the browser says draws the picture: the graphics card's own name
   * where the browser gives it out (WEBGL_debug_renderer_info), else the
   * plain RENDERER string. Read once: it cannot change under a context, and
   * asking is a round trip to the graphics process.
   */
  get rendererName(): string {
    if (this.renderer !== null) return this.renderer;
    const gl = this.gl;
    let name = "";
    try {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      name = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || "");
    } catch {
      // A browser that refuses the question has no name to give.
    }
    // A lost context answers null; ask again once it is back.
    if (name || !gl.isContextLost()) this.renderer = name;
    return name;
  }

  private maxTexture = 0;

  /** The largest texture side the graphics card takes (MAX_TEXTURE_SIZE), read once; 0 while it cannot be read. */
  get maxTextureSize(): number {
    if (this.maxTexture > 0) return this.maxTexture;
    const size = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE)) || 0;
    this.maxTexture = size;
    return size;
  }

  /** Matches the drawing buffer to the canvas's CSS size. Returns true when it changed. */
  resize(maxDpr = 2): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (!this.dirty && dpr === this.size.dpr) return false;
    this.dirty = false;
    const rect = this.canvas.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (width === this.size.width && height === this.size.height && dpr === this.size.dpr) return false;
    this.canvas.width = width;
    this.canvas.height = height;
    this.size = { width, height, cssWidth, cssHeight, dpr };
    this.gl.viewport(0, 0, width, height);
    return true;
  }

  get dimensions(): GlSize {
    return this.size;
  }

  clear(r: number, g: number, b: number): void {
    const gl = this.gl;
    gl.clearColor(r, g, b, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
}
