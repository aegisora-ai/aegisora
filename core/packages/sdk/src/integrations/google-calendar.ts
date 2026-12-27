import type {
  AegisoraTaskContract,
  AegisoraToolDefinition,
  ProtectToolsOptions,
} from "../integration/types";

/** Exact capability names. There is deliberately no delete capability. */
export const GOOGLE_CALENDAR_TOOL_NAMES = Object.freeze({
  list: "calendar.list_events",
  get: "calendar.get_event",
  create: "calendar.create_event",
} as const);

export interface GoogleCalendarEventSummary {
  id: string;
  summary?: string;
  start?: string;
  end?: string;
  location?: string;
  organizer?: string;
  attendees?: string[];
  status?: string;
  htmlLink?: string;
}

export interface GoogleCalendarEvent extends GoogleCalendarEventSummary {
  description?: string;
}

export interface GoogleCalendarCreateRequest {
  summary: string;
  start: string;
  end: string;
  description?: string;
  location?: string;
  attendees?: string[];
}

/**
 * Minimal Google Calendar surface the connector needs. Implement it with the
 * Google Calendar REST API or a mock. The connector never receives credentials
 * itself. No delete method exists on purpose.
 */
export interface GoogleCalendarClient {
  listEvents(query: {
    timeMin?: string;
    timeMax?: string;
    query?: string;
    maxResults: number;
  }): Promise<GoogleCalendarEventSummary[]>;
  getEvent(id: string): Promise<GoogleCalendarEvent>;
  createEvent(request: GoogleCalendarCreateRequest): Promise<{ id: string }>;
}

export interface GoogleCalendarConnectorOptions {
  readonly agentId: string;
  readonly contractId: string;
  readonly expiresAt?: string;
  readonly maxExecutions?: number;
  /** Default true. When false, no create tool is offered and the contract omits it. */
  readonly allowCreate?: boolean;
  /** Optional. When set, every attendee must belong to one of these domains. */
  readonly allowedAttendeeDomains?: readonly string[];
}

// Google Calendar allows event IDs of up to 1024 characters.
const EVENT_ID = /^[A-Za-z0-9_-]{1,1024}$/;
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
const ISO_TIMESTAMP =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const MAX_ATTENDEES = 20;
const MAX_SUMMARY = 200;
const MAX_LOCATION = 500;
const MAX_DESCRIPTION_CREATE = 10_000;
const MAX_DESCRIPTION_READ = 20_000;
const MAX_QUERY = 500;
const DEFAULT_RESULTS = 10;
const MAX_RESULTS = 25;

function asRecord(input: unknown, tool: string): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`${tool}: input must be an object.`);
  }
  return input as Record<string, unknown>;
}

function requireText(value: unknown, field: string, max: number, allowNewlines: boolean): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required.`);
  }
  if (value.length > max) {
    throw new Error(`${field} is too long (max ${max} characters).`);
  }
  if (!allowNewlines && /[\r\n]/.test(value)) {
    throw new Error(`${field} must not contain line breaks.`);
  }
  return value;
}

function optionalText(
  value: unknown,
  field: string,
  max: number,
  allowNewlines: boolean,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error(`${field} must be a string.`);
  }
  if (value.length > max) {
    throw new Error(`${field} is too long (max ${max} characters).`);
  }
  if (!allowNewlines && /[\r\n]/.test(value)) {
    throw new Error(`${field} must not contain line breaks.`);
  }
  return value.trim().length === 0 ? undefined : value;
}

function requireIsoTimestamp(value: unknown, field: string): { raw: string; ms: number } {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required.`);
  }
  if (!ISO_TIMESTAMP.test(value)) {
    throw new Error(`${field} must be a valid ISO-8601 timestamp.`);
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`${field} must be a valid ISO-8601 timestamp.`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`${field} must be a valid ISO-8601 timestamp.`);
  }
  return { raw: value, ms };
}

function parseAttendees(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTENDEES) {
    throw new Error(`attendees must be a list of at most ${MAX_ATTENDEES} addresses.`);
  }
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") throw new Error("attendees contains an invalid address.");
    const address = item.trim().toLowerCase();
    if (address.length > 254 || !EMAIL.test(address)) {
      throw new Error("attendees contains an invalid address.");
    }
    seen.add(address);
  }
  return [...seen];
}

function enforceDomains(addresses: string[], allowed: Set<string> | undefined, field: string): void {
  if (!allowed) return;
  for (const address of addresses) {
    const domain = address.slice(address.lastIndexOf("@") + 1);
    if (!allowed.has(domain)) {
      throw new Error(`${field} contains an attendee outside the allowed domains.`);
    }
  }
}

function toSummary(e: GoogleCalendarEventSummary): GoogleCalendarEventSummary {
  return {
    id: e.id,
    ...(e.summary !== undefined ? { summary: e.summary } : {}),
    ...(e.start !== undefined ? { start: e.start } : {}),
    ...(e.end !== undefined ? { end: e.end } : {}),
    ...(e.location !== undefined ? { location: e.location } : {}),
    ...(e.organizer !== undefined ? { organizer: e.organizer } : {}),
    ...(e.attendees !== undefined ? { attendees: [...e.attendees] } : {}),
    ...(e.status !== undefined ? { status: e.status } : {}),
    ...(e.htmlLink !== undefined ? { htmlLink: e.htmlLink } : {}),
  };
}

function parseCreateRequest(
  input: unknown,
  allowedDomains: Set<string> | undefined,
): GoogleCalendarCreateRequest {
  const args = asRecord(input, GOOGLE_CALENDAR_TOOL_NAMES.create);
  const summary = requireText(args.summary, "summary", MAX_SUMMARY, false);
  const start = requireIsoTimestamp(args.start, "start");
  const end = requireIsoTimestamp(args.end, "end");
  if (!(end.ms > start.ms)) {
    throw new Error("end must be after start.");
  }
  const description = optionalText(args.description, "description", MAX_DESCRIPTION_CREATE, true);
  const location = optionalText(args.location, "location", MAX_LOCATION, false);
  const attendees = parseAttendees(args.attendees);
  enforceDomains(attendees, allowedDomains, "attendees");
  return {
    summary,
    start: start.raw,
    end: end.raw,
    ...(description !== undefined ? { description } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(attendees.length ? { attendees } : {}),
  };
}

/**
 * Build the Google Calendar tool set and its matching task contract. The result
 * can be passed directly to protectTools(runtime, googleCalendarConnector(client, options)).
 */
export function googleCalendarConnector(
  client: GoogleCalendarClient,
  options: GoogleCalendarConnectorOptions,
): ProtectToolsOptions {
  if (!options || typeof options !== "object") {
    throw new Error("Google Calendar connector options are required.");
  }
  if (!client || typeof client !== "object") {
    throw new Error("A GoogleCalendarClient is required.");
  }

  const allowCreate = options.allowCreate !== false;
  const domains = options.allowedAttendeeDomains
    ? new Set(
        options.allowedAttendeeDomains
          .map((d) => String(d).trim().toLowerCase())
          .filter(Boolean),
      )
    : undefined;
  if (domains && domains.size === 0) {
    throw new Error("allowedAttendeeDomains must not be empty when provided.");
  }

  const tools: AegisoraToolDefinition[] = [
    {
      name: GOOGLE_CALENDAR_TOOL_NAMES.list,
      description: "List Google Calendar events and return short summaries (read-only).",
      async execute(input: unknown): Promise<unknown> {
        const args = asRecord(input ?? {}, GOOGLE_CALENDAR_TOOL_NAMES.list);
        let maxResults = DEFAULT_RESULTS;
        if (args.maxResults !== undefined) {
          if (
            !Number.isInteger(args.maxResults) ||
            (args.maxResults as number) < 1 ||
            (args.maxResults as number) > MAX_RESULTS
          ) {
            throw new Error(`maxResults must be an integer between 1 and ${MAX_RESULTS}.`);
          }
          maxResults = args.maxResults as number;
        }
        const timeMin =
          args.timeMin === undefined ? undefined : requireIsoTimestamp(args.timeMin, "timeMin");
        const timeMax =
          args.timeMax === undefined ? undefined : requireIsoTimestamp(args.timeMax, "timeMax");
        if (timeMin && timeMax && !(timeMax.ms > timeMin.ms)) {
          throw new Error("timeMax must be after timeMin.");
        }
        const query =
          args.query === undefined ? undefined : requireText(args.query, "query", MAX_QUERY, false);
        const found = await client.listEvents({
          ...(timeMin !== undefined ? { timeMin: timeMin.raw } : {}),
          ...(timeMax !== undefined ? { timeMax: timeMax.raw } : {}),
          ...(query !== undefined ? { query } : {}),
          maxResults,
        });
        return found.slice(0, maxResults).map(toSummary);
      },
    },
    {
      name: GOOGLE_CALENDAR_TOOL_NAMES.get,
      description: "Read one Google Calendar event by id (read-only).",
      async execute(input: unknown): Promise<unknown> {
        const args = asRecord(input, GOOGLE_CALENDAR_TOOL_NAMES.get);
        if (typeof args.id !== "string" || !EVENT_ID.test(args.id)) {
          throw new Error("id is invalid.");
        }
        const event = await client.getEvent(args.id);
        return {
          ...toSummary(event),
          ...(event.description !== undefined
            ? { description: event.description.slice(0, MAX_DESCRIPTION_READ) }
            : {}),
        };
      },
    },
  ];

  if (allowCreate) {
    tools.push({
      name: GOOGLE_CALENDAR_TOOL_NAMES.create,
      description: "Create a Google Calendar event. Always requires human approval.",
      preflight(input: unknown): void {
        parseCreateRequest(input, domains);
      },
      async execute(input: unknown): Promise<unknown> {
        const created = await client.createEvent(parseCreateRequest(input, domains));
        return { id: created.id };
      },
    });
  }

  const contract: AegisoraTaskContract = {
    contractId: options.contractId,
    agentId: options.agentId,
    allowedTools: tools.map((t) => t.name),
    ...(allowCreate
      ? {
          approvalRequiredTools: [GOOGLE_CALENDAR_TOOL_NAMES.create],
          recipientFields: { [GOOGLE_CALENDAR_TOOL_NAMES.create]: ["attendees"] },
        }
      : {}),
    ...(options.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
    ...(options.maxExecutions !== undefined ? { maxExecutions: options.maxExecutions } : {}),
  };

  return { agentId: options.agentId, contract, tools };
}
