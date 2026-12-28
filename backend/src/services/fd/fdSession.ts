import { RedisService } from "@ondc/ondc-automation-cache-lib";
import logger from "@ondc/automation-logger";
import { FdFlowgenMeta, SessionCache } from "../../interfaces/newSessionData";
import axios from "../../utils/axios";
import { FD_DOMAIN } from "./constants";

/**
 * FD (ONDC:FIS14:FD) session creation. The shared createSessionService (services/sessionService.ts)
 * calls fdSessionParts for an FD session and nothing else here.
 *   Read in this order: fdSessionFlows (declaration → config-service → Redis), applyFdTesting
 *   (testing mode), then fdSessionParts.
 *   Redis keys written: FDGEN::<sessionId>::<flowId> (runner config per flow, read by the playground's
 *   config-cache) and FDGEN::fixtures::<sha256> (engine fixtures, shared by identical declarations).
 */

const SESSION_EXPIRY = 3600 * 24 * 4; // the same as a session's (services/sessionService.ts)

export const isFdSession = (data: { domain?: string }) => data.domain?.trim() === FD_DOMAIN;

/** Where a generated FD flow's runner config is kept for one session; the playground reads it. */
export const fdgenKey = (sessionId: string, flowId: string) =>
  `FDGEN::${sessionId}::${flowId}`;

/**
 * Where the engine's fixtures for an FD session (its schemes, priced, built from the declaration)
 * are kept, by their sha256: sessions with the same declaration share them. The session names the
 * key (`fdFixturesKey`); the playground's engine reads it.
 */
export const fdFixturesKey = (sha256: string) => `FDGEN::fixtures::${sha256}`;

/** A session that cannot be created as asked; `status` and `body` go back to the client as they are. */
export class SessionRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.message ?? "session request refused"));
    this.name = "SessionRequestError";
  }
}

/**
 * FD has no fixed flows: the session's flows are generated from the participant's capability
 * declaration (config service, POST /ui/fd/flows). Each runnable flow's runner config is stored
 * under FDGEN::<sessionId>::<flowId>, before the session itself, so a session never names a flow
 * whose config is missing.
 */
async function fdSessionFlows(
  sessionId: string,
  data: SessionCache & { fdDeclaration?: unknown; fdTesting?: boolean },
  loggerMeta: any,
): Promise<{ flows: any[]; meta: FdFlowgenMeta; fixturesKey?: string }> {
  if (data.fdDeclaration === undefined || data.fdDeclaration === null) {
    throw new SessionRequestError(400, {
      code: "FD_DECLARATION_REQUIRED",
      message: "An FD session needs the participant's capability declaration (fdDeclaration).",
    });
  }
  let result: any;
  try {
    const response = await axios.post(
      `${process.env.CONFIG_SERVICE as string}/ui/fd/flows`,
      {
        domain: data.domain,
        version: data.version,
        // Testing mode (the workbench against itself, one session per side): both sessions get the
        // same flows and fixtures, generated for the declaration's own role (an investor app's or
        // an issuer's), so the mock on each side plays the other's counterpart; only flows with no
        // deliberate deviation.
        npType: data.fdTesting === true ? fdTestingNpType(data.fdDeclaration) : data.npType,
        declaration: data.fdDeclaration,
        ...(data.fdTesting === true ? { testing: true } : {}),
      },
    );
    result = response.data.data;
  } catch (e: any) {
    const status = e?.response?.status;
    if (status && status >= 400 && status < 500) {
      // The declaration (or the request) is wrong: hand the findings back as they are.
      throw new SessionRequestError(status, e.response.data);
    }
    throw e;
  }
  let fixturesKey: string | undefined;
  if (result.fixtures && typeof result.fixturesSha256 === "string") {
    fixturesKey = fdFixturesKey(result.fixturesSha256);
    await RedisService.setKey(fixturesKey, JSON.stringify(result.fixtures), SESSION_EXPIRY);
  }
  for (const [flowId, config] of Object.entries(result.runnerConfigs ?? {})) {
    await RedisService.setKey(fdgenKey(sessionId, flowId), JSON.stringify(config), SESSION_EXPIRY);
  }
  logger.info(
    `FD flows generated: ${result.flows.length} runnable of ${result.plan.length}`,
    loggerMeta,
  );
  const { flows, runnerConfigs: _configs, checks: _checks, fixtures: _fixtures, ...meta } = result;
  return { flows, meta: meta as FdFlowgenMeta, fixturesKey };
}

/** The role testing mode generates for: the declaration's own (BAP investor app, BPP issuer). */
export function fdTestingNpType(declaration: unknown): "BAP" | "BPP" | undefined {
  const role = (declaration as { participant?: { role?: string } } | undefined)?.participant?.role;
  return role === "INVESTOR_APP" ? "BAP" : role === "DEPOSIT_ISSUER" ? "BPP" : undefined;
}

/**
 * FD testing mode (the form's https://testing): the workbench is the participant on both sides,
 * one session per side. The session's participant is the workbench's own investor app (npType BAP)
 * or issuer (BPP) endpoint, so the mock of the other session reaches it, and requests are matched
 * to sessions by the sender's URI. The declaration is an investor app's or an issuer's: both
 * sessions generate the same flows and fixtures from it, for its role (an issuer's flows book its
 * own schemes). Edits `data` in place (the caller echoes it).
 */
export function applyFdTesting(data: SessionCache & { fdDeclaration?: any; subscriberId?: string }): void {
  const base = process.env.FD_WORKBENCH_URL_BASE?.replace(/\/+$/, "");
  const id = process.env.FD_WORKBENCH_SUBSCRIBER_ID;
  if (!base || !id) {
    throw new SessionRequestError(400, {
      code: "FD_TESTING_UNAVAILABLE",
      message: "FD testing mode needs FD_WORKBENCH_URL_BASE and FD_WORKBENCH_SUBSCRIBER_ID on ui-backend.",
    });
  }
  if (!fdTestingNpType(data.fdDeclaration)) {
    throw new SessionRequestError(400, {
      code: "FD_TESTING_DECLARATION",
      message: "FD testing mode needs an investor app's or a deposit issuer's declaration (participant.role).",
    });
  }
  data.subscriberUrl = `${base}/${data.npType === "BAP" ? "investor-app" : "issuer"}`;
  data.subscriberId = id;
  data.fdDeclaration = { ...data.fdDeclaration, participant: { ...data.fdDeclaration.participant, subscriberId: id } };
}

/**
 * The FD part of a new session: its generated flows and the FD-only session fields. The report
 * plans from fdFlowgen.plan; the playground finds the fixtures through fdFixturesKey. Testing mode
 * edits `data` first (subscriberUrl, subscriberId), and the caller reads them after.
 */
export async function fdSessionParts(
  sessionId: string,
  data: SessionCache,
  loggerMeta: any,
): Promise<{ flows: any[]; sessionFields: Record<string, unknown> }> {
  const d = data as SessionCache & { fdDeclaration?: any; fdTesting?: boolean; subscriberId?: string };
  if (d.fdTesting === true) applyFdTesting(d);
  const { flows, meta, fixturesKey } = await fdSessionFlows(sessionId, d, loggerMeta);
  return {
    flows,
    sessionFields: {
      fdDeclaration: d.fdDeclaration,
      fdFlowgen: meta,
      ...(fixturesKey ? { fdFixturesKey: fixturesKey } : {}),
      ...(d.fdTesting === true ? { fdTesting: true } : {}),
      // The NP's subscriber_id: an FD engine playing the investor app names the issuer under test by it.
      ...(d.subscriberId ? { subscriberId: d.subscriberId } : {}),
    },
  };
}
