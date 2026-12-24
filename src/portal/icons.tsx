import { useEffect, useState } from "react";
import { iconifyIconUrl, parseIconReference } from "./iconCatalog";
import { GenericServiceMark } from "./genericIcons";
import {
  DEFAULT_NETWORK_ICON,
  type PortalGenericIconKey,
  type PortalIconReference,
} from "./types";

interface IconProps {
  size?: number;
  className?: string;
}

function SvgBase({
  children,
  size = 24,
  className,
  viewBox = "0 0 24 24",
}: IconProps & {
  children: React.ReactNode;
  viewBox?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height={size}
      viewBox={viewBox}
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      {children}
    </svg>
  );
}

/** Network icon: the stored iconKey, or the default when unset. */
export function NetworkIcon({
  iconKey,
  size = 26,
  className,
}: {
  iconKey?: PortalIconReference | null;
  size?: number;
  className?: string;
}) {
  const parsed = parseIconReference(iconKey ?? null);
  const src =
    parsed.kind === "url"
      ? parsed.id
      : iconifyIconUrl(
          parsed.kind === "iconify" ? parsed.id : DEFAULT_NETWORK_ICON,
        );
  if (!src) return null;
  return (
    <img
      alt=""
      aria-hidden="true"
      className={className}
      height={size}
      src={src}
      width={size}
    />
  );
}

export function GridIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="3" y="3" width="7" height="7" rx="2" fill="currentColor" />
      <rect x="14" y="3" width="7" height="7" rx="2" fill="currentColor" />
      <rect x="3" y="14" width="7" height="7" rx="2" fill="currentColor" />
      <rect x="14" y="14" width="7" height="7" rx="2" fill="currentColor" />
    </SvgBase>
  );
}

export function MapIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M9 4.5 3.5 6.3v13.2L9 17.7l6 1.8 5.5-1.8V4.5L15 6.3 9 4.5Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="M9 4.5v13.2M15 6.3v13.2"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="12" cy="10.8" r="1.7" fill="currentColor" />
    </SvgBase>
  );
}

export function ListIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M8 6h13M8 12h13M8 18h13"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2.2"
      />
      <circle cx="3.5" cy="6" r="1.5" fill="currentColor" />
      <circle cx="3.5" cy="12" r="1.5" fill="currentColor" />
      <circle cx="3.5" cy="18" r="1.5" fill="currentColor" />
    </SvgBase>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h4M12 12h8"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
      />
      <circle cx="16" cy="7" r="2" fill="white" stroke="currentColor" strokeWidth="2" />
      <circle cx="8" cy="17" r="2" fill="white" stroke="currentColor" strokeWidth="2" />
      <circle cx="10" cy="12" r="2" fill="white" stroke="currentColor" strokeWidth="2" />
    </SvgBase>
  );
}

export function LauncherIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </SvgBase>
  );
}

export function MemoIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect
        x="5"
        y="3.5"
        width="12"
        height="17"
        rx="2"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M8.3 8h5.4M8.3 11.5h3.4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
      />
      <g transform="translate(10.4 10.4) scale(0.52)">
        <path
          d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"
          fill="white"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="3.4"
        />
        <path
          d="m15 5 4 4"
          stroke="currentColor"
          strokeWidth="3.4"
        />
      </g>
    </SvgBase>
  );
}

export function ReportIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M6 3.5h8l4 4v13H6z"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="M14 3.5v4h4M9 12h6M9 15.5h6"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </SvgBase>
  );
}

export function StatusIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M3 12h4l2.5-6 4 12 2.5-6h5"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </SvgBase>
  );
}

export function IpamIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <text
        x="12"
        y="17.4"
        fill="currentColor"
        fontSize="15"
        fontWeight="800"
        letterSpacing="-0.2"
        textAnchor="middle"
      >
        IP
      </text>
    </SvgBase>
  );
}

export function ExploreIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle
        cx="10.5"
        cy="10.5"
        fill="none"
        r="6.5"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <path
        d="M15.5 15.5 L21 21"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2.2"
      />
    </SvgBase>
  );
}

/** mdi:open-in-new */
export function OpenInNewIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M14 3v2h3.59l-9.83 9.83l1.41 1.41L19 6.41V10h2V3m-2 16H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2z"
        fill="currentColor"
      />
    </SvgBase>
  );
}

/** mdi:help */
export function HelpIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M10 19h3v3h-3zm2-17c5.35.22 7.68 5.62 4.5 9.67c-.83 1-2.17 1.66-2.83 2.5C13 15 13 16 13 17h-3c0-1.67 0-3.08.67-4.08c.66-1 2-1.59 2.83-2.25C15.92 8.43 15.32 5.26 12 5a3 3 0 0 0-3 3H6a6 6 0 0 1 6-6"
        fill="currentColor"
      />
    </SvgBase>
  );
}

/** mdi:check */
export function CheckIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z"
        fill="currentColor"
      />
    </SvgBase>
  );
}

/** mdi:lightbulb */
export function LightbulbIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7z"
        fill="currentColor"
      />
    </SvgBase>
  );
}

export function ExternalLinkIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path
        d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </SvgBase>
  );
}

function GiteaMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48">
      <path
        d="M15 15h19v9a10 10 0 0 1-10 10h-1a10 10 0 0 1-8-4"
        fill="#fff"
        stroke="#609926"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="3.2"
      />
      <path
        d="M34 19h3a4 4 0 0 1 0 8h-3M16 18V9"
        fill="none"
        stroke="#609926"
        strokeLinecap="round"
        strokeWidth="3.2"
      />
      <circle cx="16" cy="8" r="2" fill="#609926" />
      <path
        d="m21 21 4-3 4 3-4 3-4-3Zm0 6 4-3 4 3-4 3-4-3Z"
        fill="#609926"
      />
    </svg>
  );
}

function GatusMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48">
      <path
        d="m25 7 3 3 4-1 2 4 4 1v4l3 3-2 4 1 4-4 2-1 4h-4l-3 3-4-2-4 1-2-4-4-1v-4l-3-3 2-4-1-4 4-2 1-4h4l3-3 4 2Z"
        fill="#4c9e45"
      />
      <circle cx="24" cy="24" r="9" fill="#fff" />
      <path
        d="M24 18v12M18 24h12"
        stroke="#4c9e45"
        strokeLinecap="round"
        strokeWidth="4"
      />
    </svg>
  );
}

function ProxmoxMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48">
      <path
        d="M11 10 37 36M37 10 11 36"
        stroke="#2e3037"
        strokeLinecap="round"
        strokeWidth="9"
      />
      <path
        d="m11 10 8 2-6 6-2-8Zm26 0-8 2 6 6 2-8ZM11 36l8-2-6-6-2 8Zm26 0-8-2 6-6 2 8Z"
        fill="#e57000"
      />
    </svg>
  );
}

function OmvMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48">
      <rect x="8" y="6" width="32" height="36" rx="4" fill="#6c95ce" />
      <path
        d="M14 14h20M14 22h20M14 30h20M14 38h20"
        stroke="#fff"
        strokeLinecap="round"
        strokeWidth="3"
      />
      <circle cx="18" cy="14" r="1.8" fill="#fff" />
      <circle cx="18" cy="22" r="1.8" fill="#fff" />
      <circle cx="18" cy="30" r="1.8" fill="#fff" />
    </svg>
  );
}

/** The one bundled icon: shown for unset icons and failed loads. */
export function UnsetServiceIcon() {
  return <GenericServiceMark kind="applications" />;
}

export function ServiceIcon({
  iconKey,
  size = 58,
  allowRemoteAssets = true,
  serviceUrl,
}: {
  iconKey: PortalIconReference | null;
  size?: number;
  allowRemoteAssets?: boolean;
  serviceUrl?: string;
}) {
  const parsed = parseIconReference(iconKey);
  const source =
    parsed.kind === "url"
      ? parsed.id
      : parsed.kind === "iconify"
        ? (iconifyIconUrl(parsed.id) ?? undefined)
        : undefined;
  const remoteAllowed = allowRemoteAssets && Boolean(source);
  const mark =
    remoteAllowed && source ? (
      <RemoteIconImage size={size} src={source} />
    ) : (
      <UnsetServiceIcon />
    );

  return (
    <span
      className={`ouchi-service-mark ouchi-service-mark--${parsed.kind}`}
      style={{ width: size, height: size }}
    >
      {mark}
    </span>
  );
}

function RemoteIconImage({
  size,
  src,
}: {
  size: number;
  src: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) {
    return <UnsetServiceIcon />;
  }

  return (
    <img
      alt=""
      aria-hidden="true"
      className="ouchi-remote-icon"
      height={size}
      onError={() => setFailed(true)}
      src={src}
      width={size}
    />
  );
}
