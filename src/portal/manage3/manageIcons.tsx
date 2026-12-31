// Icons for interface kinds and relation names in the
// management lists.

import type { PortalInterfaceKind } from "../types";

function InterfaceBadge({
  text,
  fill,
  foreground,
}: {
  text: string;
  fill: string;
  foreground: string;
}) {
  return (
    <svg viewBox="0 0 48 48">
      <rect fill={fill} height="26" rx="7" width="42" x="3" y="11" />
      <text
        fill={foreground}
        fontFamily="sans-serif"
        fontSize={text.length > 2 ? 13 : 16}
        fontWeight="800"
        textAnchor="middle"
        x="24"
        y="30"
      >
        {text}
      </text>
    </svg>
  );
}

export function InterfaceIcon({ kind }: { kind: PortalInterfaceKind }) {
  let content: React.ReactNode;
  switch (kind) {
    case "wireguard":
      content = (
        <InterfaceBadge fill="#3b2d5c" foreground="#ffffff" text="WG" />
      );
      break;
    case "vpn":
      content = (
        <InterfaceBadge fill="#e6e2f2" foreground="#4b3a75" text="VPN" />
      );
      break;
    case "tailscale":
      content = (
        <InterfaceBadge fill="#1c1c1e" foreground="#ffffff" text="TS" />
      );
      break;
    case "vlan":
      content = (
        <InterfaceBadge fill="#e8f0e4" foreground="#3d621f" text="VLAN" />
      );
      break;
    case "internet":
      content = (
        <svg viewBox="0 0 48 48">
          <circle
            cx="24"
            cy="24"
            fill="none"
            r="16"
            stroke="#27545c"
            strokeWidth="3.5"
          />
          <ellipse
            cx="24"
            cy="24"
            fill="none"
            rx="7.5"
            ry="16"
            stroke="#4f8ea3"
            strokeWidth="3"
          />
          <path
            d="M8.5 19h31M8.5 29h31"
            fill="none"
            stroke="#4f8ea3"
            strokeWidth="3"
          />
        </svg>
      );
      break;
    case "lag":
      content = (
        <svg viewBox="0 0 48 48">
          <path
            d="M8 8h13v10h-3v5h-7v-5H8zM27 8h13v10h-3v5h-7v-5h-3z"
            fill="none"
            stroke="#27545c"
            strokeLinejoin="round"
            strokeWidth="3"
          />
          <path
            d="M14 27v6a4 4 0 0 0 4 4h12a4 4 0 0 0 4-4v-6M24 37v5"
            fill="none"
            stroke="#4f8ea3"
            strokeLinecap="round"
            strokeWidth="3.5"
          />
        </svg>
      );
      break;
    case "bridge":
      // Hub glyph, OpenWrt style: a box with a row of ports.
      content = (
        <svg viewBox="0 0 48 48">
          <rect
            fill="none"
            height="20"
            rx="3"
            stroke="#27545c"
            strokeWidth="3.5"
            width="40"
            x="4"
            y="16"
          />
          <path
            d="M11 21v5M18 21v5M25 21v5M32 21v5"
            stroke="#4f8ea3"
            strokeLinecap="round"
            strokeWidth="3.5"
          />
          <path
            d="M10 10v3M17 10v3M24 10v3M31 10v3M38 10v3"
            stroke="#27545c"
            strokeLinecap="round"
            strokeWidth="3"
          />
        </svg>
      );
      break;
    default:
      content = (
        <svg viewBox="0 0 48 48">
          <path
            d="M12 9h24v17h-6v8H18v-8h-6z"
            fill="none"
            stroke="#27545c"
            strokeDasharray={kind === "logical" ? "5 4" : undefined}
            strokeLinejoin="round"
            strokeWidth="3.5"
          />
          <path
            d="M18 15v6M24 15v6M30 15v6"
            stroke="#4f8ea3"
            strokeLinecap="round"
            strokeWidth="3.5"
          />
        </svg>
      );
  }
  return (
    <span aria-hidden="true" className="ouchi-m3-interface-icon">
      {content}
    </span>
  );
}

export function RelationNameIcon() {
  return (
    <span aria-hidden="true" className="ouchi-m3-interface-icon">
      <svg viewBox="0 0 24 24">
        <g
          fill="none"
          stroke="#3a6ea5"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.9"
        >
          <path d="M4 8h13M13 4l4 4-4 4" />
          <path d="M20 16H7M11 12l-4 4 4 4" />
        </g>
      </svg>
    </span>
  );
}
