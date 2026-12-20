/**
 * @file createPublishEvent.ts - Factory for creating publishEvent functions.
 *
 * This module provides the factory that creates bound publishEvent functions
 * for each handler invocation, automatically populating metadata.
 */

import { randomUUID } from 'crypto';
import type { MojkitTransport } from '@mojkit/bus-rabbitmq';
import type {
  PublishableEvent,
  MojkitEventMeta,
  MojkitEvent,
  PlainMojkitEvent,
} from './MojkitEvent';
import { isMojkitEventInstance, isPlainMojkitEvent } from './MojkitEvent';

/**
 * Context information bound to a publishEvent function.
 * This context is captured at handler invocation time.
 */
export interface PublishEventContext {
  /** Namespace of the handler publishing the event */
  namespace: string;

  /** Correlation ID for tracing */
  correlationId: string;

  /** Type of handler */
  handlerType: 'command' | 'saga' | 'event';

  /** Name of the handler */
  handlerName: string;
}

/**
 * RPC context for routing events to reply queues.
 * When present, publishEvent will send matching events to the reply queue
 * in addition to normal event bus routing.
 */
export interface RPCContext {
  /** Unique message ID for this RPC call */
  messageId: string;

  /** List of event names that should be sent to the reply queue */
  awaitedEvents: string[];

  /** Reply address (named queue or amq.rabbitmq.reply-to) */
  replyQueue: string;

  /** AMQP correlation id used to match the reply to the pending RPC request */
  correlationId?: string;
}

/**
 * Function type for publishing events from handlers.
 */
export type PublishEventFunction = (event: PublishableEvent) => Promise<void>;

/**
 * Create a publishEvent function bound to a specific handler context.
 *
 * The returned function automatically populates _meta with namespace,
 * correlationId, handlerType, handlerName, and publishedAt timestamp.
 * If an RPCContext is provided, matching events are also sent to the reply queue.
 *
 * @param context - Handler context (namespace, correlationId, etc.)
 * @param bus - Mojkit transport instance for sending events
 * @param rpcContext - Optional RPC context for reply queue routing
 * @returns A bound publishEvent function
 *
 * @example
 * ```typescript
 * const publishEvent = createPublishEvent(
 *   {
 *     namespace: 'Order.Management',
 *     correlationId: 'abc-123',
 *     handlerType: 'command',
 *     handlerName: 'PlaceOrder'
 *   },
 *   bus
 * );
 *
 * await publishEvent(new OrderCreatedEvent({ orderId: '123' }));
 * ```
 */
export function createPublishEvent(
  context: PublishEventContext,
  bus: MojkitTransport,
  rpcContext?: RPCContext
): PublishEventFunction {
  return async (event: PublishableEvent): Promise<void> => {
    // Extract event name and payload based on event type
    let eventName: string;
    let payload: unknown;
    let frontEndPayload: unknown | undefined;
    let busOptions: Record<string, any> | undefined;

    if (isMojkitEventInstance(event)) {
      // Class-based event
      eventName = event.eventName;
      payload = event.payload;
      frontEndPayload = event.frontEndPayload;
      busOptions = event.busOptions;
    } else if (isPlainMojkitEvent(event)) {
      // Plain object event
      eventName = event.name;
      payload = event.payload;
      frontEndPayload = event.frontEndPayload;
      busOptions = event.busOptions;
    } else {
      throw new Error(
        'Invalid event format. Event must be a MojkitEvent instance or a plain object with "name" and "payload" fields.'
      );
    }

    // Create metadata
    const meta: MojkitEventMeta = {
      namespace: context.namespace,
      correlationId: context.correlationId,
      handlerType: context.handlerType,
      handlerName: context.handlerName,
      publishedAt: new Date().toISOString(),
    };

    // Attach metadata to the event (for read-only access)
    if (isMojkitEventInstance(event)) {
      event._meta = meta;
    } else {
      (event as PlainMojkitEvent)._meta = meta;
    }

    // Prepare the payload with metadata
    const payloadWithMeta = {
      ...(typeof payload === 'object' && payload !== null ? payload : { value: payload }),
      _meta: meta,
    };

    // If RPC context is present and this event is awaited, send to reply queue
    if (rpcContext && rpcContext.awaitedEvents.includes(eventName)) {
      await bus.sendToReplyQueue(
        rpcContext.replyQueue,
        {
          type: 'event',
          messageId: rpcContext.messageId,
          eventName,
          payload: payloadWithMeta,
        },
        rpcContext.correlationId,
      );
    }

    // Send the event via the bus
    await bus.sendEvent({
      kind: 'event',
      namespace: context.namespace,
      name: eventName,
      payload: payloadWithMeta,
      context: {
        correlationId: context.correlationId,
        ...(frontEndPayload ? { frontEndPayload } : {}),
      },
      ...(busOptions || {}),
    });
  };
}
