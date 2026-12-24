import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  PortalConnectorLayer,
  type RelationConnector,
} from "../src/portal/PortalConnectorLayer";

const handlers = {
  onPointerEnter: vi.fn(),
  onPointerLeave: vi.fn(),
  onPointerMove: vi.fn(),
};

function connector(overrides: Partial<RelationConnector>): RelationConnector {
  return {
    id: "r1-0-0",
    kind: "relation",
    color: "#d63a2f",
    tooltip: "PoE",
    startLabel: "PSE",
    endLabel: "PD",
    d: "M 0 0 L 100 0",
    startX: 0,
    startY: 0,
    endX: 100,
    endY: 0,
    startSide: "right",
    endSide: "left",
    ...overrides,
  };
}

describe("PortalConnectorLayer endpoint labels", () => {
  it("shows endpoint labels permanently for always-mode connectors", () => {
    render(
      <PortalConnectorLayer
        connectors={[connector({ always: true })]}
        handlers={handlers}
      />,
    );
    expect(screen.getByText("PSE")).toBeInTheDocument();
    expect(screen.getByText("PD")).toBeInTheDocument();
  });

  it("keeps endpoint labels hover-only for selected-mode connectors", () => {
    render(
      <PortalConnectorLayer
        connectors={[connector({})]}
        handlers={handlers}
      />,
    );
    expect(screen.queryByText("PSE")).not.toBeInTheDocument();
    expect(screen.queryByText("PD")).not.toBeInTheDocument();
  });

  it("gives system relation tooltips the square-cornered class", () => {
    render(
      <PortalConnectorLayer
        connectors={[connector({ system: true, tooltip: "踏み台" })]}
        handlers={handlers}
        tooltip={{ id: "r1-0-0", text: "踏み台", x: 10, y: 10, system: true }}
      />,
    );
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveClass("ouchi-relation-tooltip--system");
    expect(
      tooltip.querySelector(".ouchi-relation-chip-mark--system"),
    ).toBeInTheDocument();
  });

  it("keeps user relation tooltips rounded", () => {
    render(
      <PortalConnectorLayer
        connectors={[connector({})]}
        handlers={handlers}
        tooltip={{ id: "r1-0-0", text: "PoE", x: 10, y: 10 }}
      />,
    );
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).not.toHaveClass("ouchi-relation-tooltip--system");
    expect(
      tooltip.querySelector(".ouchi-relation-chip-mark"),
    ).toBeInTheDocument();
    expect(
      tooltip.querySelector(".ouchi-relation-chip-mark--system"),
    ).not.toBeInTheDocument();
  });

  it("shows endpoint labels while the connector's device is selected", () => {
    render(
      <PortalConnectorLayer
        connectors={[connector({ selected: true })]}
        handlers={handlers}
      />,
    );
    expect(screen.getByText("PSE")).toBeInTheDocument();
    expect(screen.getByText("PD")).toBeInTheDocument();
  });

  it("shows the relation name at the line midpoint in always mode", () => {
    const { container } = render(
      <PortalConnectorLayer
        connectors={[
          connector({
            always: true,
            nameLabel: "PoE",
            startLabel: "",
            endLabel: "",
          }),
        ]}
        handlers={handlers}
      />,
    );
    const label = container.querySelector(".ouchi-relation-name-label");
    expect(label).toHaveTextContent("PoE");
    expect(label).not.toHaveClass("ouchi-relation-name-label--system");
    expect(label).toHaveStyle({ left: "50px", top: "0px" });
  });

  it("shows the relation name at the midpoint while selected", () => {
    const { container } = render(
      <PortalConnectorLayer
        connectors={[
          connector({
            selected: true,
            nameLabel: "PoE",
            startLabel: "",
            endLabel: "",
          }),
        ]}
        handlers={handlers}
      />,
    );
    expect(
      container.querySelector(".ouchi-relation-name-label"),
    ).toHaveTextContent("PoE");
  });

  it("hides the midpoint name in always mode when an endpoint label is set", () => {
    const { container } = render(
      <PortalConnectorLayer
        connectors={[
          connector({ always: true, nameLabel: "PoE", endLabel: "" }),
        ]}
        handlers={handlers}
      />,
    );
    expect(
      container.querySelector(".ouchi-relation-name-label"),
    ).not.toBeInTheDocument();
    // The endpoint label itself stays visible.
    expect(screen.getByText("PSE")).toBeInTheDocument();
  });

  it("hides the midpoint name while selected when endpoint labels are set", () => {
    const { container } = render(
      <PortalConnectorLayer
        connectors={[connector({ selected: true, nameLabel: "PoE" })]}
        handlers={handlers}
        tooltip={{ id: "r1-0-0", text: "PoE", x: 10, y: 10 }}
      />,
    );
    expect(
      container.querySelector(".ouchi-relation-name-label"),
    ).not.toBeInTheDocument();
    // The relation name is still available on hover, as in rc12.
    expect(screen.getByRole("tooltip")).toHaveTextContent("PoE");
  });

  it("hides the relation name label when neither always nor selected", () => {
    const { container } = render(
      <PortalConnectorLayer
        connectors={[connector({ nameLabel: "PoE" })]}
        handlers={handlers}
      />,
    );
    expect(
      container.querySelector(".ouchi-relation-name-label"),
    ).not.toBeInTheDocument();
  });

  it("gives the system relation name label the square-cornered class", () => {
    const { container } = render(
      <PortalConnectorLayer
        connectors={[
          connector({
            always: true,
            system: true,
            tooltip: "踏み台",
            nameLabel: "踏み台",
            // The system relation carries no endpoint labels, so
            // its midpoint name label stays always-on.
            startLabel: undefined,
            endLabel: undefined,
          }),
        ]}
        handlers={handlers}
      />,
    );
    const label = container.querySelector(".ouchi-relation-name-label");
    expect(label).toHaveTextContent("踏み台");
    expect(label).toHaveClass("ouchi-relation-name-label--system");
  });
});
