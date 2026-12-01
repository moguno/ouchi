import {
  PORTAL_GENERIC_ICON_KEYS,
  PORTAL_ICON_KEYS,
  type PortalIconKind,
  type PortalIconReference,
} from "./types";

/**
 * Service icons come in three flavours: unset (null), which renders
 * one bundled placeholder icon; an explicit image URL (`url:`); and
 * an Iconify reference (`iconify:<prefix>:<name>`), rendered through
 * the portal's own /iconify proxy (which fronts a self-hosted Iconify
 * API or the public one). Legacy references from earlier models are
 * normalized on read: `dashboard:slug` becomes its CDN image URL, and
 * bundled generic / preset references and the retired `favicon`
 * reference become unset.
 */
const DASHBOARD_ICON_CDN_BASE =
  "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg";

/**
 * Icons are requested from the portal origin under /iconify, which the
 * portal server proxies to the configured Iconify API (a self-hosted
 * instance in the shipped compose setup, the public API otherwise).
 * Static builds without a portal server (the GitHub Pages demo) set
 * VITE_ICONIFY_API_BASE to the public API instead.
 */
export const ICONIFY_API_BASE =
  import.meta.env?.VITE_ICONIFY_API_BASE ?? "/iconify";

function isIconifyNamePart(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function iconifyIconReference(
  prefix: string,
  name: string,
): PortalIconReference {
  return `iconify:${prefix}:${name}`;
}

/** Splits an Iconify id ("prefix:name") or returns null when invalid. */
export function parseIconifyId(
  id: string,
): { prefix: string; name: string } | null {
  const separator = id.indexOf(":");
  if (separator <= 0) {
    return null;
  }
  const prefix = id.slice(0, separator);
  const name = id.slice(separator + 1);
  if (!isIconifyNamePart(prefix) || !isIconifyNamePart(name)) {
    return null;
  }
  return { prefix, name };
}

export function iconifyIconUrl(id: string): string | null {
  const parsed = parseIconifyId(id);
  if (!parsed) {
    return null;
  }
  return `${ICONIFY_API_BASE}/${parsed.prefix}/${parsed.name}.svg`;
}

function isHttpImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function isDashboardSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(value);
}

export function urlIconReference(url: string): PortalIconReference {
  return `url:${url.trim()}`;
}

export function tryNormalizeIconReference(
  value: unknown,
): PortalIconReference | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  if (!normalized) {
    return undefined;
  }
  if (isHttpImageUrl(normalized)) {
    return urlIconReference(normalized);
  }
  const separator = normalized.indexOf(":");
  if (separator <= 0) {
    return undefined;
  }
  const kind = normalized.slice(0, separator).toLowerCase();
  const id = normalized.slice(separator + 1).trim();
  if (kind === "url" && isHttpImageUrl(id)) {
    return urlIconReference(id);
  }
  if (kind === "dashboard" && isDashboardSlug(id)) {
    return urlIconReference(
      `${DASHBOARD_ICON_CDN_BASE}/${encodeURIComponent(id.toLowerCase())}.svg`,
    );
  }
  if (kind === "iconify") {
    const parsed = parseIconifyId(id.toLowerCase());
    if (parsed) {
      return iconifyIconReference(parsed.prefix, parsed.name);
    }
  }
  return undefined;
}

/** Bundled generic / preset references retired by the three-choice model. */
export function isLegacyGenericIconReference(value: unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const normalized = value.trim();
  if (!normalized) {
    return false;
  }
  const lower = normalized.toLowerCase();
  if (
    (PORTAL_GENERIC_ICON_KEYS as string[]).includes(lower) ||
    (PORTAL_ICON_KEYS as string[]).includes(lower)
  ) {
    return true;
  }
  const separator = normalized.indexOf(":");
  if (separator <= 0) {
    return false;
  }
  const kind = normalized.slice(0, separator).toLowerCase();
  return kind === "generic" || kind === "preset";
}

export function normalizeServiceIconReference(
  iconKey: unknown,
  legacyFaviconUrl?: unknown,
  fallback: PortalIconReference | null = null,
): PortalIconReference | null {
  if (iconKey === null) {
    return null;
  }
  const normalized = tryNormalizeIconReference(iconKey);
  if (normalized) {
    return normalized;
  }
  if (isLegacyGenericIconReference(iconKey)) {
    return null;
  }
  const legacyUrl = tryNormalizeIconReference(legacyFaviconUrl);
  if (legacyUrl && legacyUrl.startsWith("url:")) {
    return legacyUrl;
  }
  return fallback;
}

export function isIconReference(value: unknown): boolean {
  return tryNormalizeIconReference(value) !== undefined;
}

export function parseIconReference(value: unknown): {
  kind: PortalIconKind;
  id: string;
  reference: PortalIconReference | null;
} {
  const reference = normalizeServiceIconReference(value);
  if (reference === null) {
    return { kind: "unset", id: "", reference: null };
  }
  if (reference.startsWith("iconify:")) {
    return {
      kind: "iconify",
      id: reference.slice("iconify:".length),
      reference,
    };
  }
  return { kind: "url", id: reference.slice("url:".length), reference };
}

export function iconReferenceKind(value: unknown): PortalIconKind {
  return parseIconReference(value).kind;
}

export function iconReferenceId(value: unknown): string {
  return parseIconReference(value).id;
}

export function iconReferenceLabel(value: unknown): string {
  const parsed = parseIconReference(value);
  if (parsed.kind === "url") {
    return "URLアイコン";
  }
  if (parsed.kind === "iconify") {
    return "Iconifyアイコン";
  }
  return "未設定";
}
