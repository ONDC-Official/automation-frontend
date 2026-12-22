import { RedisService } from "@ondc/ondc-automation-cache-lib";
import { FdFlowgenMeta, SessionCache, SubscriberCache } from "../interfaces/newSessionData";
import { saveLog } from "../utils/console";
import axios from "../utils/axios";
import logger from "@ondc/automation-logger";
import { saveSessionSettingsInDb, SettingChange, upsertSessionInDb } from "./dbService";
import { resolveChangedBy } from "./sessionOwnerService";
const SESSION_EXPIRY = 3600 * 24 * 4; // 48 hour
const EXPECTATION_EXPIRY = 5 * 60 * 1000; // 5 minutes

/**
 * Settings whose value really changed. A setting a session has never saved counts
 * as off, because that is how the website shows it.
 */
export const settingChanges = (
  previous: Partial<Record<string, boolean>> = {},
  next: Record<string, boolean>,
): SettingChange[] =>
  Object.keys(next)
    .filter((setting) => typeof next[setting] === "boolean")
    .filter((setting) => Boolean(previous[setting]) !== next[setting])
    .map((setting) => ({
      setting,
      previousValue: Boolean(previous[setting]),
      newValue: next[setting],
    }));

/** Saved for the Portal API. Redis stays the copy that test runs read. */
const recordSettings = async (
  sessionId: string,
  previous: Partial<Record<string, boolean>> | undefined,
  next: Record<string, boolean>,
  authorization: string | undefined,
  loggerMeta: any,
) => {
  const changes = settingChanges(previous, next);
  await saveSessionSettingsInDb(sessionId, {
    settings: next,
    changes,
    changedBy: changes.length
      ? await resolveChangedBy(authorization, loggerMeta)
      : undefined,
  });
};

// FLOWGEN: everything from here to createSessionService is new (FD session creation).
//   Read in this order: fdSessionFlows (declaration → config-service → Redis), applyFdTesting
//   (testing mode), then the FD branch inside createSessionService.
//   Redis keys written: FDGEN::<sessionId>::<flowId> (runner config per flow, read by the playground's
//   config-cache) and FDGEN::fixtures::<sha256> (engine fixtures, shared by identical declarations).
export const FD_DOMAIN = "ONDC:FIS14:FD";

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
        // same flows and fixtures, generated from the investor app's declaration, so the mock on
        // each side plays the other's counterpart; only flows with no deliberate deviation.
        npType: data.fdTesting === true ? "BAP" : data.npType,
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

/**
 * FD testing mode (the form's https://testing): the workbench is the participant on both sides,
 * one session per side. The session's participant is the workbench's own investor app (npType BAP)
 * or issuer (BPP) endpoint, so the mock of the other session reaches it, and requests are matched
 * to sessions by the sender's URI. The declaration must be an investor app's: both sessions
 * generate the same flows and fixtures from it. Edits `data` in place (the caller echoes it).
 */
function applyFdTesting(data: SessionCache & { fdDeclaration?: any; subscriberId?: string }): void {
  const base = process.env.FD_WORKBENCH_URL_BASE?.replace(/\/+$/, "");
  const id = process.env.FD_WORKBENCH_SUBSCRIBER_ID;
  if (!base || !id) {
    throw new SessionRequestError(400, {
      code: "FD_TESTING_UNAVAILABLE",
      message: "FD testing mode needs FD_WORKBENCH_URL_BASE and FD_WORKBENCH_SUBSCRIBER_ID on ui-backend.",
    });
  }
  if (data.fdDeclaration?.participant?.role !== "INVESTOR_APP") {
    throw new SessionRequestError(400, {
      code: "FD_TESTING_DECLARATION",
      message: "FD testing mode generates both sides' flows from an investor app's declaration.",
    });
  }
  data.subscriberUrl = `${base}/${data.npType === "BAP" ? "investor-app" : "issuer"}`;
  data.subscriberId = id;
  data.fdDeclaration = { ...data.fdDeclaration, participant: { ...data.fdDeclaration.participant, subscriberId: id } };
}

export const createSessionService = async (
  sessionId: string,
  data: SessionCache,
  loggerMeta: any,
) => {
  if (data.domain?.trim() === FD_DOMAIN && (data as any).fdTesting === true) applyFdTesting(data as any);
  const { npType, domain, version, subscriberUrl, env, usecaseId } = data;

  logger.info(
    `[createSessionService] userId received: ${data.userId ?? "NOT PROVIDED"}`,
    loggerMeta,
  );

  let flows: any[];
  let fdFlowgen: FdFlowgenMeta | undefined;
  let fdFixtures: string | undefined;
  // FLOWGEN: the PR fetched fixed flows from /ui/flow for every domain. FD now generates them per
  // session instead; the else branch is the PR's code, unchanged, for every other domain.
  if (domain?.trim() === FD_DOMAIN) {
    ({ flows, meta: fdFlowgen, fixturesKey: fdFixtures } = await fdSessionFlows(sessionId, data, loggerMeta));
  } else {
    const flowResponse = await axios.get(
      `${process.env.CONFIG_SERVICE as string}/ui/flow`,
      {
        params: {
          domain: domain,
          version: version,
          usecase: usecaseId,
        },
      },
    );
    flows = flowResponse.data.data.flows;
  }
  const map: Record<string, any> = {};
  for (const flow of flows) {
    map[flow.id] = flow;
  }

  let finalCache: SessionCache = {
    transactionIds: [],
    flowMap: {},
    npType,
    domain,
    version,
    subscriberUrl,
    env,
    usecaseId: usecaseId,
    sessionDifficulty: {
      sensitiveTTL: true,
      useGateway: false,
      stopAfterFirstNack: true,
      protocolValidations: true,
      timeValidations: true,
      headerValidaton: true,
      useGzip: false,
    },
    flowConfigs: map,
    activeFlow: null,
    activeStep: 0,
    // FLOWGEN: FD-only session fields (types in interfaces/newSessionData.ts). The report plans
    // from fdFlowgen.plan; the playground finds the fixtures through fdFixturesKey.
    ...(fdFlowgen ? { fdDeclaration: data.fdDeclaration, fdFlowgen } : {}),
    ...(fdFixtures ? { fdFixturesKey: fdFixtures } : {}),
    ...(fdFlowgen && data.fdTesting === true ? { fdTesting: true } : {}),
    // The NP's subscriber_id: an FD engine playing the investor app names the issuer under test by it.
    ...(data.subscriberId ? { subscriberId: data.subscriberId } : {}),
  };

  try {
    await RedisService.setKey(
      sessionId,
      JSON.stringify(finalCache),
      SESSION_EXPIRY,
    );

    upsertSessionInDb(sessionId, {
      userId: data.userId,
      orgId: data.orgId,
      npType,
      npId: subscriberUrl,
      usecaseId: usecaseId,
      domain,
      version,
      settings: finalCache.sessionDifficulty,
    }).catch((e) => logger.error("DB session upsert failed", loggerMeta, e));

    logger.info("Session created successfully", loggerMeta, finalCache);
    return "Session created successfully";
  } catch (e: any) {
    logger.error("Error creating session", loggerMeta, e);
    throw new Error("Error creating session");
  }
};

export const createSessionWithCompleteData = async (
  sessionId: string,
  sessionData: SessionCache,
  loggerMeta: any,
) => {
  await RedisService.setKey(
    sessionId,
    JSON.stringify(sessionData),
    SESSION_EXPIRY,
  );
  logger.info("Playground Session created successfully", loggerMeta);
  return "Playground Session created successfully";
};

export const setMockSession = async (
  sessionId: string,
  playgroundConfig: any,
  loggerMeta: any,
) => {
  logger.info(
    `Setting playground config for session ${sessionId} as PLAYGROUND_${sessionId}`,
    loggerMeta,
  );
  await RedisService.setKey(
    "PLAYGROUND_" + sessionId,
    JSON.stringify(playgroundConfig),
    SESSION_EXPIRY,
  );
  return "Playground config set successfully";
};

export const getSessionService = async (sessionId: string) => {
  try {
    const sessionData = await RedisService.getKey(sessionId);
    if (!sessionData) {
      throw new Error("Session not found");
    }
    return JSON.parse(sessionData) as SessionCache;
  } catch (e: any) {
    logger.error("Error fetching session", e);
    throw new Error("Error fetching session");
  }
};

export const updateSessionService = async (
  sessionId: string,
  data: Partial<SessionCache>,
  loggerMeta: any,
  authorization?: string,
) => {
  const {
    subscriberId,
    npType,
    domain,
    subscriberUrl,
    env,
    activeFlow,
    activeStep,
  } = data;

  try {
    // Retrieve the session data from Redis
    const sessionData = await RedisService.getKey(sessionId);

    if (!sessionData) {
      throw new Error("Session not found");
    }

    const session: SessionCache = JSON.parse(sessionData);
    const previousSettings = session.sessionDifficulty;
    // A GCR compliance session keeps the settings it was created with.
    const sessionDifficulty = session.sessionDifficulty?.gcrMode
      ? undefined
      : data.sessionDifficulty;

    // Update session data fields
    if (subscriberId) session.subscriberId = subscriberId;
    if (subscriberUrl) session.subscriberUrl = subscriberUrl;
    if (npType) session.npType = npType;
    if (domain) session.domain = domain;
    if (sessionDifficulty) session.sessionDifficulty = sessionDifficulty;
    if (env) session.env = env;
    if (activeFlow)
      session.activeFlow = activeFlow === "NONE" ? null : activeFlow;
    if (activeStep) session.activeStep = activeStep;

    // Save the updated session data back to Redis
    await RedisService.setKey(
      sessionId,
      JSON.stringify(session),
      SESSION_EXPIRY,
    );
    // Deliberately does NOT write flowMap.
    //
    // Two different things share that name. `SessionCache.flowMap` (above, and
    // in interfaces/newSessionData.ts) is `flowId -> transactionId`. automation-db's
    // `SessionDetails.flowMap` is `flowId -> "PASS" | "FAIL"` — a per-flow verdict
    // map owned by the report service. They are not interchangeable: stamping the
    // cache's keys into the verdict field made every merely-started flow count as
    // a failed one on the business dashboard.
    //
    // "This flow was attempted" belongs in `flows[]`, recorded via
    // POST /api/sessions/flows/:sessionId (see dbService.addFlowToSession).
    //
    // The upsert itself stays: it touches `updatedAt`, which the dashboard sorts
    // and exports on as the session's last-activity signal.
    upsertSessionInDb(sessionId, {
      npType: session.npType,
    }).catch((e) => logger.error("DB session upsert failed", loggerMeta, e));
    if (sessionDifficulty) {
      recordSettings(
        sessionId,
        previousSettings,
        sessionDifficulty,
        authorization,
        loggerMeta,
      ).catch((e) => logger.error("Saving settings to DB failed", loggerMeta, e));
    }
    return "Session updated successfully";
  } catch (error: any) {
    logger.error("Error updating session", loggerMeta, error);
    throw new Error("Error updating session");
  }
};

export const clearFlowService = async (
  sessionId: string,
  flowId: string,
  loggerMeta: any,
) => {
  try {
    const sessionData = await RedisService.getKey(sessionId);
    if (!sessionData) {
      throw new Error("Session not found");
    }

    const session: SessionCache = JSON.parse(sessionData);
    logger.debug(JSON.stringify(session));
    const transactionId = session.flowMap[flowId];
    if (transactionId) {
      const index = session.transactionIds.indexOf(transactionId);
      if (index > -1) {
        session.transactionIds.splice(index, 1);
      }
    }
    session.flowMap[flowId] = undefined;
    await RedisService.setKey(
      sessionId,
      JSON.stringify(session),
      SESSION_EXPIRY,
    );
  } catch (e: any) {
    logger.error("Error clearing flow", loggerMeta, e);
    throw new Error("Error clearing flow");
  }
};

export const createExpectationService = async (
  subscriberUrl: string,
  flowId: string,
  sessionId: string,
  expectedAction: string,
): Promise<string> => {
  try {
    // Fetch existing session data from Redis
    const sessionData = await RedisService.getKey(subscriberUrl);

    let parsed: SubscriberCache = { activeSessions: [] };

    if (sessionData) {
      const paraseSession = JSON.parse(sessionData);
      if (paraseSession.activeSessions) {
        parsed = JSON.parse(sessionData);
      }
    }

    // Remove expired expectations and check for conflicts
    parsed.activeSessions = parsed.activeSessions.filter((expectation) => {
      const isExpired = new Date(expectation.expireAt) < new Date();

      if (isExpired) return false; // Remove expired session

      if (expectation.sessionId === sessionId) {
        saveLog(
          sessionId,
          `Expectation already exists for sessionId: ${sessionId}`,
          "error",
        );
        throw new Error(
          `Expectation already exists for sessionId: ${sessionId} and flowId: ${flowId}`,
        );
      }

      if (expectation.expectedAction === expectedAction) {
        saveLog(
          sessionId,
          `Expectation already exists for action: ${expectedAction}`,
          "error",
        );
        throw new Error(
          `Expectation already exists for the action: ${expectedAction}`,
        );
      }

      return true; // Keep valid expectations
    });

    // Add new expectation
    const expireAt = new Date(Date.now() + EXPECTATION_EXPIRY).toISOString();

    const expectation = {
      sessionId,
      flowId,
      expectedAction,
      expireAt,
    };

    parsed.activeSessions.push(expectation);

    saveLog(sessionId, `waiting for action: ${expectedAction}`);
    // Update Redis with the modified session data
    await RedisService.setKey(subscriberUrl, JSON.stringify(parsed));
    await RedisService.setKey(subscriberUrl, JSON.stringify(parsed));

    return "Expectation created successfully";
  } catch (error: any) {
    logger.error(
      "Error creating expectation",
      {
        subscriberUrl,
        flowId,
        sessionId,
        expectedAction,
      },
      error,
    );
    throw new Error(`Failed to create expectation: ${error.message}`);
  }
};

export const deleteExpectationService = async (
  sessionId: string,
  subscriberUrl: string,
) => {
  try {
    const subscriberData = await RedisService.getKey(subscriberUrl);
    if (!subscriberData) {
      logger.warning("No Expectation found for subscriber", {
        subscriberUrl,
        sessionId,
      });
      return;
    }

    const parsed: SubscriberCache = JSON.parse(subscriberData);
    logger.debug("Parsed data" + JSON.stringify(parsed));
    if (parsed.activeSessions === undefined) {
      throw new Error("No active sessions found");
    }
    parsed.activeSessions = parsed.activeSessions.filter(
      (expectation) => expectation.sessionId !== sessionId,
    );

    await RedisService.setKey(subscriberUrl, JSON.stringify(parsed));
  } catch (e: any) {
    logger.error("Error deleting expectation", { sessionId, subscriberUrl }, e);
    throw new Error("Error deleting expectation");
  }
};

export const getTransactionDataService = async (
  transaction_id: string,
  subscriber_url: string,
) => {
  try {
    const key = `${transaction_id}::${subscriber_url}`;
    const data = await RedisService.getKey(key);
    if (!data) {
      throw new Error("Transaction data not found");
    }
    return JSON.parse(data);
  } catch (e: any) {
    logger.error(
      "Error fetching transaction data",
      { transaction_id, subscriber_url },
      e,
    );
    throw new Error("Error fetching transaction data");
  }
};

export const requestForFlowPermissionService = async (
  subscriberUrl: string,
  action: string,
) => {
  const subscriberData = await RedisService.getKey(subscriberUrl);
  logger.info("request for flow permission subscriber data:", subscriberData);
  if (!subscriberData) {
    return {
      valid: true,
      message: "Subscriber not found",
    };
  }
  const parsed: SubscriberCache = JSON.parse(subscriberData);
  if (parsed.activeSessions === undefined) {
    return {
      valid: true,
      message: "No active sessions found",
    };
  }
  parsed.activeSessions = parsed.activeSessions.filter((expectation) => {
    const isExpired = new Date(expectation.expireAt) < new Date();
    if (isExpired) return false; // Remove expired session
    return true; // Keep valid expectations
  });
  const actionExists = parsed.activeSessions.some(
    (expectation) => expectation.expectedAction === action,
  );
  await RedisService.setKey(subscriberUrl, JSON.stringify(parsed));
  if (actionExists) {
    return {
      valid: false,
      message: `Already expecting action: ${action} for subscriber: ${subscriberUrl}`,
    };
  }
  return {
    valid: true,
    message: `Subscriber: ${subscriberUrl} is ready for action: ${action}`,
  };
};

export const updateFlowService = async (
  sessionId: string,
  flows: any[],
  loggerMeta: any,
) => {
  try {
    // Retrieve the session data from Redis
    const sessionData = await RedisService.getKey(sessionId);

    if (!sessionData) {
      throw new Error("Session not found");
    }

    const session: SessionCache = JSON.parse(sessionData);
    const map: Record<string, any> = {};

    if (flows) {
      for (const flow of flows) {
        map[flow.id] = flow;
      }

      session.flowConfigs = map;
    }

    // Save the updated session data back to Redis
    await RedisService.setKey(
      sessionId,
      JSON.stringify(session),
      SESSION_EXPIRY,
    );
    logger.info("Flow updated successfully", {
      ...flows,
      ...loggerMeta,
    });
    return "Flow updated successfully";
  } catch (error: any) {
    logger.error("Error updating flow", loggerMeta, error);
    throw new Error("Error updating flow");
  }
};
