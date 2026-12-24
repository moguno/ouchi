import { Fragment } from "react";
import { iconifyIconUrl, parseIconReference } from "./iconCatalog";
import {
  alarmVariant,
  isRangeMapValue,
  statusPropertyRows,
  type StatusEntryView,
  type StatusPropertyValue,
} from "./statusPresentation";

/** A text-height segmented meter (2026-12-09): five segments of
 * 20% each, the current segment filled partway. It sits at the
 * right edge of the card line instead of a full-width bar, so a
 * gauged line stays one row tall. */
export function SegmentMeter({ ratio }: { ratio: number }) {
  const percent = Math.min(100, Math.max(0, ratio * 100));
  // The whole gauge takes the usage band's colour (2026-12-13
  // user decision): under 20% black, then blue, green, yellow,
  // and red from 80%. An unknown ratio keeps the CSS colour.
  const color = !Number.isFinite(ratio)
    ? undefined
    : percent < 20
      ? "#222222"
      : percent < 40
        ? "#2f6fd0"
        : percent < 60
          ? "#3d9b4f"
          : percent < 80
            ? "#e8c832"
            : "#d43a2f";
  return (
    <span aria-hidden="true" className="ouchi-status-segmeter">
      {[0, 1, 2, 3, 4].map((index) => {
        const fill = Math.min(
          100,
          Math.max(0, (percent - index * 20) * 5),
        );
        return (
          <span className="ouchi-status-segmeter-seg" key={index}>
            <span
              className="ouchi-status-segmeter-fill"
              style={{ height: `${fill}%`, background: color }}
            />
          </span>
        );
      })}
    </span>
  );
}

/** A range-map folded (2026-12-13): the element gauges stand
 * in a row, right-aligned — the card form, and the detail
 * popup's folded form. */
export function RangeMapGauges({ value }: { value: StatusPropertyValue }) {
  if (!isRangeMapValue(value)) {
    return null;
  }
  return (
    <span className="ouchi-status-range-map-gauges">
      {value.value.map((element, index) => (
        <SegmentMeter
          key={`${element.label}-${index}`}
          ratio={element.max > 0 ? element.current / element.max : NaN}
        />
      ))}
    </span>
  );
}

/** One property value as display lines: scalars are one line,
 * arrays stack one labelled line per element (sda / sdb / …).
 * Every line is one row (2026-12-09, cards and detail alike):
 * label, right-aligned value, and a text-height segmented meter
 * at the right edge; lines of a property without a ratio reserve
 * the meter's slot when a sibling line has one, so the values
 * stay in one column. Long strings wrap to two lines
 * (long-string) or truncate with an ellipsis on cards, and read
 * in full via the tooltip; the detail popup unwraps them via
 * its own overrides. */
/** The icon a string property may carry (an ouchi icon
 * identifier, e.g. an OS logo): rendered small beside the text.
 * Anything that does not resolve to an Iconify image renders
 * nothing — a metric row never shows a placeholder. */
export function MetricIcon({ icon }: { icon: string }) {
  const parsed = parseIconReference(icon);
  const src = parsed.kind === "iconify" ? iconifyIconUrl(parsed.id) : null;
  if (!src) {
    return null;
  }
  return (
    <img
      alt=""
      className="ouchi-status-metric-icon"
      onError={(event) => {
        event.currentTarget.style.display = "none";
      }}
      src={src}
    />
  );
}

export function PropertyValueLines({ value }: { value: StatusPropertyValue }) {
  if (isRangeMapValue(value)) {
    return (
      <span className="ouchi-status-metric-value">
        <span className="ouchi-status-metric-line">
          <RangeMapGauges value={value} />
        </span>
      </span>
    );
  }
  const rows = statusPropertyRows(value);
  const anyRatio = rows.some((row) => row.ratio !== undefined);
  return (
    <span className="ouchi-status-metric-value">
      {rows.map((row, index) => (
        <span
          className={`ouchi-status-metric-item${
            alarmClass(row.alarmLevel)
              ? ` ${alarmClass(row.alarmLevel)}`
              : ""
          }`}
          key={row.label ?? index}
        >
          <span className="ouchi-status-metric-line">
            {row.label && (
              <span
                className="ouchi-status-metric-label"
                title={row.label}
              >
                {row.label}
              </span>
            )}
            <span
              className={
                row.wrap
                  ? "ouchi-status-metric-text ouchi-status-metric-text--long"
                  : "ouchi-status-metric-text"
              }
              title={row.text}
            >
              {row.icon && <MetricIcon icon={row.icon} />}
              {row.text}
            </span>
            {row.ratio !== undefined ? (
              <SegmentMeter ratio={row.ratio} />
            ) : anyRatio ? (
              <span
                aria-hidden="true"
                className="ouchi-status-segmeter ouchi-status-segmeter--empty"
              />
            ) : null}
          </span>
        </span>
      ))}
    </span>
  );
}

/** The tint class for an alarmed property's value area. */
export function alarmClass(level?: string): string | undefined {
  const variant = alarmVariant(level);
  return variant ? `ouchi-status-metric-alarm--${variant}` : undefined;
}

export function MetricValue({
  entry,
  propertyKey,
}: {
  entry: StatusEntryView | undefined;
  propertyKey: string;
}) {
  const value = entry?.properties?.[propertyKey];
  if (!entry || entry.timedOut || !value) {
    return <span className="ouchi-status-metric-value">—</span>;
  }
  return <PropertyValueLines value={value} />;
}

/**
 * The status view (2026-12-05 design): an overview of device cards
 * for comparing reported metrics side by side — which machine has
 * room for the next service. Cards are devices; metrics run down
 * the card so the same row can be compared across cards.
 * Read-only; statuses are volatile. Clicking a card opens the
 * detail popup with the full, untruncated status and spec
 * (2026-12-06) — the earlier below-the-grid profile stays gone.
 */
