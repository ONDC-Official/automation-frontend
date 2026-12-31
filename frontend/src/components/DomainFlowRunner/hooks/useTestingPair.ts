import { useEffect, useRef } from "react";
import { v4 as uuidv4 } from "uuid";
import type { FlowMap, MappedStep } from "@/types/flow-state-type";
import type { SessionCache } from "@/types/session-types";
import {
    useAddFlowToSessionInDBMutation,
    useClearFlowDataMutation,
    useDeleteExpectationMutation,
    useLazyGetMappedFlowQuery,
    useLazyGetSessionByIdQuery,
    useNewFlowMutation,
    useProceedFlowMutation,
    usePutCacheDataMutation,
} from "@store/api";

const PROCEED_INTERVAL_MS = 2000;

/** Why a case cannot start in the other tab's session, in words for the user. */
export class TestingPairError extends Error {}

/**
 * The step a flow stands on, when the page has to move it on: one the workbench sends by
 * itself. These are the rules by which MappedFlow moves on the flows of its own session.
 */
export const stepToProceed = ({ sequence }: Pick<FlowMap, "sequence">): MappedStep | undefined => {
    const index = sequence.findIndex((step) => step.status !== "COMPLETE");
    const step = sequence[index];
    if (!step) return undefined;
    if (step.status === "RESPONDING") return step.force_proceed ? step : undefined;
    return step.status === "INPUT-REQUIRED" && index !== 0 && !step.input?.length
        ? step
        : undefined;
};

/**
 * `https://testing` runs a GCR case in two sessions, one per tab. This is the other tab's:
 * it is started and stopped from here, and moved on while this tab runs the case, since a tab
 * in the background does not poll.
 */
export const useTestingPair = (
    pairSessionId: string | undefined,
    flowId: string,
    isRunning: boolean
) => {
    const [getSession] = useLazyGetSessionByIdQuery();
    const [getMappedFlow] = useLazyGetMappedFlowQuery();
    const [newFlow] = useNewFlowMutation();
    const [proceedFlow] = useProceedFlowMutation();
    const [putCacheData] = usePutCacheDataMutation();
    const [clearFlowData] = useClearFlowDataMutation();
    const [deleteExpectation] = useDeleteExpectationMutation();
    const [addFlowToSessionInDB] = useAddFlowToSessionInDBMutation();
    const proceededRef = useRef(new Set<string>());

    const readSession = async (sessionId: string) =>
        (await getSession({ sessionId }).unwrap()) as unknown as SessionCache;

    useEffect(() => {
        if (!pairSessionId || !isRunning) return;
        let isBusy = false;
        const proceed = async () => {
            if (isBusy || document.visibilityState !== "visible") return;
            isBusy = true;
            try {
                const session = (await getSession({
                    sessionId: pairSessionId,
                }).unwrap()) as unknown as SessionCache;
                const transactionId = session.flowMap?.[flowId];
                if (!transactionId || session.activeFlow !== flowId) return;
                const step = stepToProceed(
                    await getMappedFlow({ sessionId: pairSessionId, transactionId }).unwrap()
                );
                if (!step) return;
                const key = `${transactionId}|${step.actionId}`;
                if (proceededRef.current.has(key)) return;
                proceededRef.current.add(key);
                await proceedFlow({
                    sessionId: pairSessionId,
                    transactionId,
                    ...(step.status === "INPUT-REQUIRED" ? { inputs: {} } : {}),
                })
                    .unwrap()
                    .catch((e) => {
                        proceededRef.current.delete(key);
                        throw e;
                    });
            } catch (e) {
                console.error("Could not move the other tab's session on", e);
            } finally {
                isBusy = false;
            }
        };
        const timer = setInterval(() => void proceed(), PROCEED_INTERVAL_MS);
        return () => clearInterval(timer);
    }, [pairSessionId, flowId, isRunning, getSession, getMappedFlow, proceedFlow]);

    if (!pairSessionId) return undefined;

    return {
        sessionId: pairSessionId,

        /** The other session, when it is free to run this case. */
        ready: async (): Promise<SessionCache> => {
            const session = await readSession(pairSessionId).catch(() => {
                throw new TestingPairError(
                    "The other tab's session has expired. Start a new testing session."
                );
            });
            if (session.activeFlow && session.activeFlow !== flowId) {
                const other = session.flowConfigs?.[session.activeFlow];
                throw new TestingPairError(
                    `The other tab is running "${other?.title ?? session.activeFlow}". Stop it first.`
                );
            }
            return session;
        },

        /** Starts a new run of the case there. Its answer holds `inputs` when it needs some. */
        start: async (session: SessionCache) => {
            await deleteExpectation({
                sessionId: pairSessionId,
                subscriberUrl: session.subscriberUrl,
            });
            if (session.flowMap?.[flowId]) {
                await clearFlowData({ sessionId: pairSessionId, flowId });
            }
            void addFlowToSessionInDB({
                sessionId: pairSessionId,
                flow: { id: flowId, status: "PENDING" },
            });
            await putCacheData({
                data: { activeFlow: flowId },
                sessionId: pairSessionId,
            }).unwrap();
            return newFlow({
                sessionId: pairSessionId,
                flowId,
                transactionId: uuidv4(),
            }).unwrap();
        },

        /** Stops the case there, unless that session has moved on to another flow. */
        stop: async () => {
            const session = await readSession(pairSessionId);
            if (session.activeFlow !== flowId) return;
            await deleteExpectation({
                sessionId: pairSessionId,
                subscriberUrl: session.subscriberUrl,
            });
            await putCacheData({ data: { activeFlow: "NONE" }, sessionId: pairSessionId });
        },
    };
};
