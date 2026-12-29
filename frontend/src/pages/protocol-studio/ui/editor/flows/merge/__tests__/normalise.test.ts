import type { FlowEntry } from "@/types/apiShared/developerGuide/developerGuide.types";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import {
    getNodeMatchKey,
    normaliseFlow,
} from "@pages/protocol-studio/ui/editor/flows/merge/normalise";

/**
 * A TRV11 "station code" order flow: the happy path through select → confirm,
 * each callback answering its request. A representative published v1 flow — the
 * repo ships published flows only from the live spec endpoint at runtime, so the
 * fixtures are built here in the shape `toPublishedFlow` consumes (`FlowEntry`).
 */
const STATION_CODE_FLOW_ORDER: FlowEntry = {
    type: "flow",
    flowId: "STATION_CODE_ORDER",
    usecase: "TRV11",
    tags: ["PRIMARY"],
    description: "Book a metro ticket by station code.",
    config: {
        meta: { flowName: "Station code order" },
        steps: [
            { api: "search", action_id: "search", owner: "BAP" },
            { api: "on_search", action_id: "on_search", owner: "BPP", responseFor: "search" },
            { api: "select", action_id: "select", owner: "BAP" },
            { api: "on_select", action_id: "on_select", owner: "BPP", responseFor: "select" },
            { api: "init", action_id: "init", owner: "BAP" },
            { api: "on_init", action_id: "on_init", owner: "BPP", responseFor: "init" },
            { api: "confirm", action_id: "confirm", owner: "BAP" },
            { api: "on_confirm", action_id: "on_confirm", owner: "BPP", responseFor: "confirm" },
        ],
    } as FlowEntry["config"],
};

/**
 * A technical-cancellation flow: a cancel request, its callback, then an
 * unsolicited status push. Exercises the request / callback / unsolicited node
 * kinds and a `null` `responseFor`.
 */
const TECHNICAL_CANCELLATION_FLOW: FlowEntry = {
    type: "flow",
    flowId: "TECHNICAL_CANCELLATION",
    usecase: "TRV11",
    tags: ["SECONDARY"],
    description: "Cancel a booking for a technical reason.",
    config: {
        meta: { flowName: "Technical cancellation" },
        steps: [
            { api: "cancel", action_id: "cancel", owner: "BAP" },
            { api: "on_cancel", action_id: "on_cancel", owner: "BPP", responseFor: "cancel" },
            { api: "on_status", action_id: "on_status", owner: "BPP", unsolicited: true },
        ],
    } as FlowEntry["config"],
};

const ORIGIN = { x: 0, y: 0 };

describe("normaliseFlow", () => {
    describe("STATION_CODE_FLOW_ORDER", () => {
        const flow = toPublishedFlow(STATION_CODE_FLOW_ORDER);
        const result = normaliseFlow(flow);

        it("produces the SAME nodes today's import (toGraphFragment) produces", () => {
            const imported = toGraphFragment(flow, ORIGIN, new Set<string>());
            expect(result.nodes.map((n) => n.node)).toEqual(imported.nodes);
        });

        it("carries the source flow id on the result and on every node", () => {
            expect(result.sourceFlowKey).toBe("TRV11::STATION_CODE_ORDER");
            expect(result.nodes.every((n) => n.sourceFlowKey === "TRV11::STATION_CODE_ORDER")).toBe(
                true
            );
        });

        it("derives a match key per node from api + owner + responseFor", () => {
            const byId = new Map(result.nodes.map((n) => [n.node.id, n]));
            expect(byId.get("search")?.matchKey).toBe("BAP::search::");
            // The callback's responseFor is the request node's id, so it is part of the key.
            expect(byId.get("on_search")?.matchKey).toBe("BPP::on_search::search");
            expect(result.nodes.every((n) => n.matchKey === getNodeMatchKey(n.node))).toBe(true);
        });

        it("keeps the flow's edges, wiring each callback to its request as a response", () => {
            const imported = toGraphFragment(flow, ORIGIN, new Set<string>());
            expect(result.edges.map((e) => [e.from, e.to, e.kind])).toEqual(
                imported.edges.map((e) => [e.from, e.to, e.kind])
            );
            const toOnSearch = result.edges.find((e) => e.to === "on_search");
            expect(toOnSearch?.kind).toBe("response");
        });
    });

    describe("TECHNICAL_CANCELLATION_FLOW", () => {
        const flow = toPublishedFlow(TECHNICAL_CANCELLATION_FLOW);
        const result = normaliseFlow(flow);

        it("produces the SAME nodes today's import (toGraphFragment) produces", () => {
            const imported = toGraphFragment(flow, ORIGIN, new Set<string>());
            expect(result.nodes.map((n) => n.node)).toEqual(imported.nodes);
        });

        it("records provenance and a match key on every node", () => {
            expect(result.sourceFlowKey).toBe("TRV11::TECHNICAL_CANCELLATION");
            for (const n of result.nodes) {
                expect(n.sourceFlowKey).toBe("TRV11::TECHNICAL_CANCELLATION");
                expect(n.matchKey).toBe(getNodeMatchKey(n.node));
            }
        });

        it("keys a request, a callback and an unsolicited node distinctly", () => {
            const byId = new Map(result.nodes.map((n) => [n.node.id, n]));
            expect(byId.get("cancel")?.matchKey).toBe("BAP::cancel::");
            expect(byId.get("on_cancel")?.matchKey).toBe("BPP::on_cancel::cancel");
            // Unsolicited: no request answered, so responseFor is empty in the key.
            expect(byId.get("on_status")?.node.responseFor).toBeNull();
            expect(byId.get("on_status")?.matchKey).toBe("BPP::on_status::");
        });
    });
});
