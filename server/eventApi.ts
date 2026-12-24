import type { PluginActionTarget, PluginInfoInput } from "./db";

// ouchi's internal event API (2026-12-08 design): the single,
// canonical surface for events inside ouchi. Timing lives inside
// ouchi (the tick source publishes here); plugins are never a
// timing source.
//
// Outbound events are published here and delivered to registered
// plugins' mail slots by the transport (server/plugins.ts), which is
// just one subscriber; the transport adds the wire fields (API base
// URL, boot id, tick count, timestamp) when it posts. Inbound events
// arrive from the transport (a tick's response body carries the
// plugin's queued events) and are published here for internal
// consumers (e.g. the join consumer that writes plugin information
// to the database).
//
// Delivery is best-effort everywhere: a lost event is acceptable.

export type OutboundEvent =
  /** Handshake: targeted at one plugin, or all when pluginId is
   * omitted (ouchi startup). */
  | { type: "connect"; pluginId?: number }
  /** The ouchi tick (published every 5 seconds by the tick source). */
  | { type: "tick" }
  | { type: "targets-changed" }
  /** Initial setup (2026-12-23): the user pressed 初期セットアップ
   * on the empty-project tutorial. Broadcast to every registered
   * plugin; the bundled pochi answers by drawing the network,
   * device and service ouchi itself runs on into the project.
   * hostname/port are the outward address the browser opened the
   * portal on (window.location), projectId the tutorial's
   * project. The outcome returns as a report echoing requestId. */
  | {
      type: "initial-setup";
      requestId: string;
      projectId: number;
      hostname: string;
      port: number;
    }
  | { type: "commit-request"; requestId: string }
  /** A user pressed one of the plugin's declared actions in the
   * portal (2026-12-08). Targeted at that plugin only. projectId
   * is the portal's active project at press time (context, not a
   * parameter); params are the user-supplied values validated
   * against the declaration. The outcome returns as a notify
   * event echoing requestId. */
  | {
      type: "action";
      pluginId: number;
      actionId: string;
      requestId: string;
      projectId: number | null;
      params: Record<string, unknown>;
      /** The validated invocation target, normalized server-side:
       * ids the target kind does not use are null. */
      target: {
        type: PluginActionTarget;
        deviceId: number | null;
        interfaceId: number | null;
        serviceId: number | null;
      };
    };

export type InboundEvent =
  | { type: "join"; pluginId: number; info: PluginInfoInput }
  | { type: "notify"; pluginId: number; event: unknown };

type Handler<T> = (event: T) => void;

export class EventApi {
  private readonly outboundHandlers = new Set<Handler<OutboundEvent>>();
  private readonly inboundHandlers = new Set<Handler<InboundEvent>>();

  /** Subscribe to events addressed to plugins (mail-slot delivery). */
  onOutbound(handler: Handler<OutboundEvent>): () => void {
    this.outboundHandlers.add(handler);
    return () => this.outboundHandlers.delete(handler);
  }

  /** Publish an event for delivery to registered plugins. */
  publishOutbound(event: OutboundEvent): void {
    for (const handler of this.outboundHandlers) {
      handler(event);
    }
  }

  /** Subscribe to events that arrived from plugins. */
  onInbound(handler: Handler<InboundEvent>): () => void {
    this.inboundHandlers.add(handler);
    return () => this.inboundHandlers.delete(handler);
  }

  /** Publish an event that arrived from a plugin. */
  publishInbound(event: InboundEvent): void {
    for (const handler of this.inboundHandlers) {
      handler(event);
    }
  }
}
