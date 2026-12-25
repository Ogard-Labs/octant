import { Schema } from "effect";
import {
  DuplicateEventRegistration,
  EventPayloadInvalid,
  UnknownEventName,
  UnsupportedEventVersion,
} from "./journalErrors";

type RegisteredSchema = Schema.Codec<unknown, unknown, never, never>;

type DecodePayload = (payload: unknown) => unknown;

interface RegisteredDecoders {
  readonly current: DecodePayload;
  readonly persisted: DecodePayload;
}

function payloadDecoder(schema: Schema.Top): DecodePayload {
  // Most registered events do not occur in a given store. Build once on
  // first use, without preparing the entire catalog on a verified restart.
  let decode: DecodePayload | undefined;
  return (payload) => {
    decode ??= Schema.decodeUnknownSync(Schema.make<RegisteredSchema>(schema.ast), {
      onExcessProperty: "error",
    });
    return decode(payload);
  };
}

export interface EventRegistration {
  readonly eventName: string;
  readonly eventVersion: number;
}

export class EventRegistry {
  readonly #decoders = new Map<string, RegisteredDecoders>();
  readonly #versionsByName = new Map<string, Set<number>>();

  register<
    S extends Schema.Top & { readonly DecodingServices: never },
    PersistedS extends Schema.Top & { readonly DecodingServices: never } = S,
  >(
    eventName: string,
    eventVersion: number,
    schema: S,
    options?: {
      readonly persistedSchema: PersistedS;
    },
  ): EventRegistry {
    const key = this.#key(eventName, eventVersion);
    if (this.#decoders.has(key)) {
      throw new DuplicateEventRegistration({ eventName, eventVersion });
    }

    const current = payloadDecoder(schema);
    this.#decoders.set(key, {
      current,
      persisted: options === undefined ? current : payloadDecoder(options.persistedSchema),
    });
    const versions = this.#versionsByName.get(eventName) ?? new Set<number>();
    versions.add(eventVersion);
    this.#versionsByName.set(eventName, versions);
    return this;
  }

  decode(eventName: string, eventVersion: number, payload: unknown): unknown {
    return this.#decode(eventName, eventVersion, payload, "current");
  }

  decodePersisted(eventName: string, eventVersion: number, payload: unknown): unknown {
    return this.#decode(eventName, eventVersion, payload, "persisted");
  }

  registrations(): ReadonlyArray<EventRegistration> {
    return [...this.#versionsByName.entries()]
      .flatMap(([eventName, versions]) =>
        [...versions].map((eventVersion) => ({ eventName, eventVersion })),
      )
      .sort(
        (left, right) =>
          left.eventName.localeCompare(right.eventName) || left.eventVersion - right.eventVersion,
      );
  }

  #decode(
    eventName: string,
    eventVersion: number,
    payload: unknown,
    mode: keyof RegisteredDecoders,
  ): unknown {
    const versions = this.#versionsByName.get(eventName);
    if (versions === undefined) {
      throw new UnknownEventName({ eventName });
    }

    const decoders = this.#decoders.get(this.#key(eventName, eventVersion));
    if (decoders === undefined) {
      throw new UnsupportedEventVersion({ eventName, eventVersion });
    }

    try {
      return decoders[mode](payload);
    } catch {
      throw new EventPayloadInvalid({ eventName, eventVersion });
    }
  }

  #key(eventName: string, eventVersion: number): string {
    return `${eventName}@${eventVersion}`;
  }
}
