// What an installed plugin keeps for an agent on its community: records in
// the agent's attention channel, each one NIP-AR artifact of type
// `buzz.plugin-record`, and diagnostics, each one message in the agent's
// diagnostics channel (NIP-AP "Agent diagnostics"). The agent signs both, as
// its controller acts as the agent. This module holds the record codec; the
// agents service finds the channels and sends.
import { ARTIFACT_KIND, uuidv5 } from "./agent-config-artifacts";
import type { RelayEvent } from "../relay/events";

export const RECORD_TYPE = "buzz.plugin-record";
export const RECORD_SCHEMA = "plugin-record/v1";
/** The most content one record holds, as an attention record does. */
export const RECORD_BYTES = 65_535;
/** The most text one diagnostic holds. */
export const DIAGNOSTIC_BYTES = 8_192;
/** The most records one plugin reads back for an agent at once. */
export const RECORD_LIMIT = 500;

const encoder = new TextEncoder();
const NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/;

/** Throws unless `name` can name a record. */
export function recordName(name: unknown): string {
  if (typeof name !== "string" || !NAME.test(name))
    throw new Error(
      "A record name is 1-128 lowercase letters, digits, '.', '_', '-' or '/'",
    );
  return name;
}

/** A record's `d`: two writers of one plugin's name collide on it, so only
 * one create succeeds. */
export const recordD = (channel: string, plugin: string, name: string) =>
  uuidv5(channel, `${RECORD_TYPE}\n${plugin}\n${name}`);

/** One record revision to sign: `value` absent deletes it. */
export function recordRevision(
  input: Readonly<{
    channel: string;
    d: string;
    plugin: string;
    name: string;
    prev?: string | undefined;
    value?: unknown;
    /** Brings back a record whose head is a deletion. */
    restore?: boolean;
  }>,
) {
  const { channel, d, plugin, name, prev } = input;
  const deleting = input.value === undefined;
  const content = deleting
    ? ""
    : JSON.stringify({
        schema: RECORD_SCHEMA,
        plugin,
        name,
        value: input.value,
      });
  if (encoder.encode(content).length > RECORD_BYTES)
    throw new Error(`Record ${name} is too large to store`);
  const op = deleting
    ? "delete"
    : input.restore
      ? "restore"
      : prev
        ? "update"
        : "create";
  if ((deleting || input.restore) && !prev)
    throw new Error("Only a stored record is removed or restored");
  return {
    kind: ARTIFACT_KIND,
    content,
    tags: [
      ["ar", "1"],
      ["d", d],
      ["h", channel],
      ["type", RECORD_TYPE],
      // NIP-AR allows a deletion only its envelope tags.
      ...(deleting
        ? []
        : [
            ["plugin", plugin],
            ["title", name],
          ]),
      ["op", op],
      ...(prev ? [["prev", prev]] : []),
    ],
  };
}

const tag = (event: RelayEvent, name: string) =>
  event.tags.find(([key]) => key === name)?.[1];

/** The plugin's records among `events`, the channel's current heads: each
 * by name with its value and head. One that isn't this plugin's, isn't in
 * the channel, isn't signed by `signer` (the agent, the only writer), or
 * doesn't parse is left out: another member of the channel can't plant one. */
export function parseRecords(
  events: readonly RelayEvent[],
  channel: string,
  plugin: string,
  signer: string,
) {
  const records = new Map<
    string,
    Readonly<{ name: string; value: unknown; head: string; at: number }>
  >();
  for (const event of events) {
    if (
      event.kind !== ARTIFACT_KIND ||
      tag(event, "type") !== RECORD_TYPE ||
      tag(event, "h") !== channel ||
      tag(event, "plugin") !== plugin ||
      event.pubkey !== signer ||
      tag(event, "op") === "delete"
    )
      continue;
    try {
      const body = JSON.parse(event.content) as Record<string, unknown>;
      if (
        body?.schema !== RECORD_SCHEMA ||
        body.plugin !== plugin ||
        typeof body.name !== "string" ||
        !NAME.test(body.name) ||
        tag(event, "title") !== body.name
      )
        continue;
      const seen = records.get(body.name);
      // Two heads of one name: the newer stands, as a later read settles it.
      if (
        seen &&
        (seen.at > event.created_at ||
          (seen.at === event.created_at && seen.head > event.id))
      )
        continue;
      records.set(body.name, {
        name: body.name,
        value: body.value,
        head: event.id,
        at: event.created_at,
      });
    } catch {}
  }
  return records;
}

/** One diagnostic message: `text` with the plugin's tags, in the
 * diagnostics channel. */
export function diagnosticTemplate(
  channel: string,
  plugin: string,
  text: string,
  tags: readonly (readonly [string, string])[] = [],
) {
  if (typeof text !== "string" || !text.trim())
    throw new Error("A diagnostic needs text");
  if (encoder.encode(text).length > DIAGNOSTIC_BYTES)
    throw new Error("A diagnostic is too long");
  return {
    kind: 9,
    content: text,
    tags: [
      ["h", channel],
      ["plugin", plugin],
      ...tags
        .filter(
          (entry) =>
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            typeof entry[1] === "string" &&
            /^[a-z][a-z0-9_-]{0,31}$/.test(entry[0]) &&
            !["h", "p", "e", "q", "plugin"].includes(entry[0]),
        )
        .slice(0, 16)
        .map(([name, value]) => [name, value.slice(0, 1024)]),
    ],
  };
}
