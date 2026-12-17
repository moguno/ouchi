import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Self-hosted Iconify data, bundled with the portal.
 *
 * The full `@iconify/json` package (every icon set) ships as a
 * regular dependency, so the portal serves
 * `/iconify/<prefix>/<name>.svg` and `/iconify/search` itself and
 * no separate Iconify API container (or public API) is involved.
 * Icon sets are loaded lazily, one JSON file per prefix, and kept
 * in a small cache; startup reads nothing.
 *
 * Search needs the name list of every set. The shipped build
 * generates `iconify-index.json` next to the server bundle (see
 * scripts/generate-iconify-index.mjs); without it (development),
 * the index is built by scanning the set files on first search.
 */

interface IconData {
  body: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  rotate?: number;
  hFlip?: boolean;
  vFlip?: boolean;
}

interface IconAlias {
  parent: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  rotate?: number;
  hFlip?: boolean;
  vFlip?: boolean;
}

interface IconSet {
  prefix: string;
  width?: number;
  height?: number;
  icons: Record<string, IconData>;
  aliases?: Record<string, IconAlias>;
}

export interface IconifyStoreOptions {
  /** Directory holding `<prefix>.json` set files. Defaults to the
   * bundled `@iconify/json` package. Injectable for tests. */
  dataDir?: string;
  /** Prebuilt search index (`{prefix: [name, ...]}`). Defaults to
   * `iconify-index.json` next to this module when present. */
  indexPath?: string;
}

const NAME_PART = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_CACHED_SETS = 16;

function defaultDataDir(): string {
  const require = createRequire(import.meta.url);
  return dirname(require.resolve("@iconify/json/json/mdi.json"));
}

export class IconifyStore {
  private readonly dataDir: string;
  private readonly indexPath: string | null;
  private readonly sets = new Map<string, IconSet | null>();
  private searchIndex: Map<string, string[]> | null = null;

  constructor(options: IconifyStoreOptions = {}) {
    this.dataDir = options.dataDir ?? defaultDataDir();
    if (options.indexPath !== undefined) {
      this.indexPath = options.indexPath;
    } else if (options.dataDir !== undefined) {
      this.indexPath = null;
    } else {
      const candidate = join(
        dirname(fileURLToPath(import.meta.url)),
        "iconify-index.json",
      );
      this.indexPath = existsSync(candidate) ? candidate : null;
    }
  }

  private loadSet(prefix: string): IconSet | null {
    const cached = this.sets.get(prefix);
    if (cached !== undefined) {
      // Refresh recency for the simple LRU below.
      this.sets.delete(prefix);
      this.sets.set(prefix, cached);
      return cached;
    }
    let set: IconSet | null = null;
    try {
      set = JSON.parse(
        readFileSync(join(this.dataDir, `${prefix}.json`), "utf8"),
      ) as IconSet;
    } catch {
      set = null;
    }
    this.sets.set(prefix, set);
    if (this.sets.size > MAX_CACHED_SETS) {
      const oldest = this.sets.keys().next().value;
      if (oldest !== undefined) {
        this.sets.delete(oldest);
      }
    }
    return set;
  }

  /** Resolves an icon (following aliases) or returns null. */
  private resolveIcon(
    prefix: string,
    name: string,
  ): (IconData & { setWidth?: number; setHeight?: number }) | null {
    const set = this.loadSet(prefix);
    if (set === null) {
      return null;
    }
    let current = name;
    let overrides: Partial<IconData> = {};
    // Alias chains are short; the bound only guards against cycles
    // in malformed data.
    for (let depth = 0; depth < 8; depth += 1) {
      const icon = set.icons[current];
      if (icon !== undefined) {
        return {
          ...icon,
          ...overrides,
          setWidth: set.width,
          setHeight: set.height,
        };
      }
      const alias = set.aliases?.[current];
      if (alias === undefined) {
        return null;
      }
      const { parent, ...rest } = alias;
      overrides = { ...rest, ...overrides };
      current = parent;
    }
    return null;
  }

  /**
   * Renders one icon as a standalone SVG document, or null when
   * the prefix or name is unknown. `width`/`height` mirror the
   * Iconify API query parameters of the same name.
   */
  renderSvg(
    prefix: string,
    name: string,
    size: { width?: string; height?: string } = {},
  ): string | null {
    if (!NAME_PART.test(prefix) || !NAME_PART.test(name)) {
      return null;
    }
    const icon = this.resolveIcon(prefix, name);
    if (icon === null) {
      return null;
    }
    const left = icon.left ?? 0;
    const top = icon.top ?? 0;
    const width = icon.width ?? icon.setWidth ?? 16;
    const height = icon.height ?? icon.setHeight ?? 16;

    let body = icon.body;
    const flips: string[] = [];
    if (icon.hFlip) {
      flips.push(`translate(${2 * left + width} 0) scale(-1 1)`);
    }
    if (icon.vFlip) {
      flips.push(`translate(0 ${2 * top + height}) scale(1 -1)`);
    }
    if (flips.length > 0) {
      body = `<g transform="${flips.join(" ")}">${body}</g>`;
    }

    const rotate = ((icon.rotate ?? 0) % 4 + 4) % 4;
    let viewBox = `${left} ${top} ${width} ${height}`;
    let viewWidth = width;
    let viewHeight = height;
    if (rotate === 1) {
      body = `<g transform="rotate(90)">${body}</g>`;
      viewBox = `${-(top + height)} ${left} ${height} ${width}`;
      viewWidth = height;
      viewHeight = width;
    } else if (rotate === 2) {
      body = `<g transform="rotate(180)">${body}</g>`;
      viewBox = `${-(left + width)} ${-(top + height)} ${width} ${height}`;
    } else if (rotate === 3) {
      body = `<g transform="rotate(270)">${body}</g>`;
      viewBox = `${top} ${-(left + width)} ${height} ${width}`;
      viewWidth = height;
      viewHeight = width;
    }

    const scaled = (value: string | undefined, ratio: number) =>
      value !== undefined && /^\d+(?:\.\d+)?$/.test(value)
        ? String(Math.round(Number(value) * ratio))
        : undefined;
    const outWidth =
      size.width ??
      scaled(size.height, viewWidth / viewHeight) ??
      String(viewWidth);
    const outHeight =
      size.height ??
      scaled(size.width, viewHeight / viewWidth) ??
      String(viewHeight);
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" ` +
      `width="${outWidth}" height="${outHeight}" ` +
      `viewBox="${viewBox}">${body}</svg>`
    );
  }

  private loadSearchIndex(): Map<string, string[]> {
    if (this.searchIndex !== null) {
      return this.searchIndex;
    }
    const index = new Map<string, string[]>();
    if (this.indexPath !== null) {
      try {
        const parsed = JSON.parse(
          readFileSync(this.indexPath, "utf8"),
        ) as Record<string, string[]>;
        for (const [prefix, names] of Object.entries(parsed)) {
          index.set(prefix, names);
        }
        this.searchIndex = index;
        return index;
      } catch {
        // Fall through to scanning the set files.
      }
    }
    for (const file of readdirSync(this.dataDir)) {
      if (!file.endsWith(".json")) {
        continue;
      }
      const prefix = file.slice(0, -".json".length);
      try {
        const set = JSON.parse(
          readFileSync(join(this.dataDir, file), "utf8"),
        ) as IconSet;
        index.set(prefix, [
          ...Object.keys(set.icons),
          ...Object.keys(set.aliases ?? {}),
        ]);
      } catch {
        // A malformed set file simply does not take part in search.
      }
    }
    this.searchIndex = index;
    return index;
  }

  /**
   * Keyword search over every bundled set, in the shape the icon
   * picker expects from the Iconify API: `{icons: ["prefix:name"]}`.
   * Every query token must appear in the icon name.
   */
  search(query: string, limit: number): { icons: string[]; total: number } {
    const tokens = query
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 0);
    if (tokens.length === 0) {
      return { icons: [], total: 0 };
    }
    const needle = tokens.join("-");
    const scored: {
      id: string;
      score: number;
      length: number;
      setSize: number;
    }[] = [];
    for (const [prefix, names] of this.loadSearchIndex()) {
      for (const name of names) {
        if (!tokens.every((token) => name.includes(token))) {
          continue;
        }
        let score: number;
        if (name === needle) {
          score = 0;
        } else if (name.startsWith(`${needle}-`)) {
          score = 1;
        } else if (name.includes(`-${needle}`)) {
          score = 2;
        } else {
          score = 3;
        }
        scored.push({
          id: `${prefix}:${name}`,
          score,
          length: name.length,
          setSize: names.length,
        });
      }
    }
    // Ties go to the larger set first: the big general-purpose sets
    // (mdi, material-symbols, ...) are what the picker usually wants,
    // and alphabetical order would bury them under obscure prefixes.
    scored.sort(
      (a, b) =>
        a.score - b.score ||
        a.length - b.length ||
        b.setSize - a.setSize ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    return {
      icons: scored.slice(0, limit).map((entry) => entry.id),
      total: scored.length,
    };
  }
}
