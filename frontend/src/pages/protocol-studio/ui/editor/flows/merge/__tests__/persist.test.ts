import type { MockPlaygroundConfigV2Type } from "@ondc/automation-mock-runner";

import {
    STUDIO_PROJECT_KIND,
    type StudioProjectContent,
} from "@pages/protocol-studio/persistence/project-file";
import { SPEC_REPO } from "@pages/protocol-studio/ui/editor/contracts/github";
import {
    createConfigServiceTarget,
    createGithubTarget,
    createMemoryTarget,
    githubWriteLocation,
    parseConsolidation,
    persistConsolidation,
    roundTripConsolidation,
    serializeConsolidation,
} from "@pages/protocol-studio/ui/editor/flows/merge/persist";
import {
    toGraphFragment,
    toPublishedFlow,
} from "@pages/protocol-studio/ui/editor/flows/published-flow";
import type { StudioGraph } from "@pages/protocol-studio/ui/editor/types";

import type { FlowEntry, FlowStep } from "@/types/apiShared/developerGuide/developerGuide.types";

/**
 * Fixtures are built the way the other merge tests do — an inline `FlowEntry`
 * through the REAL pipeline `toPublishedFlow` → `toGraphFragment`. Two flows are
 * folded into one graph (unique ids via the `taken` set), so the content under
 * test is a genuinely CONSOLIDATED graph, not a hand-written one.
 */
const ORIGIN = { x: 0, y: 0 };

const makeFlow = (flowId: string, steps: FlowStep[]): FlowEntry => ({
    type: "flow",
    flowId,
    usecase: "TRV11",
    tags: ["PRIMARY"],
    description: "A booking flow.",
    config: { meta: { flowName: flowId }, steps } as FlowEntry["config"],
});

const METRO_STEPS: FlowStep[] = [
    {
        api: "search",
        action_id: "search",
        owner: "BAP",
        mock: { defaultPayload: { context: { action: "search" }, message: { intent: "metro" } } },
    },
    {
        api: "on_search",
        action_id: "on_search",
        owner: "BPP",
        responseFor: "search",
        mock: {
            defaultPayload: {
                context: { action: "on_search" },
                message: { catalog: { id: "C1" } },
            },
            saveData: { providerId: "$.message.catalog.id" },
        },
    },
];

const BUS_STEPS: FlowStep[] = [
    {
        api: "select",
        action_id: "select",
        owner: "BAP",
        mock: {
            defaultPayload: { context: { action: "select" }, message: { order: { id: "O1" } } },
        },
    },
    {
        api: "on_select",
        action_id: "on_select",
        owner: "BPP",
        responseFor: "select",
        mock: {
            defaultPayload: {
                context: { action: "on_select" },
                message: { quote: { price: "9" } },
            },
        },
    },
];

/** A consolidated graph: two published flows folded into one, ids kept unique. */
const consolidatedGraph = (): StudioGraph => {
    const metro = toGraphFragment(
        toPublishedFlow(makeFlow("metro", METRO_STEPS)),
        ORIGIN,
        new Set()
    );
    const taken = new Set(metro.nodes.map((node) => node.id));
    const bus = toGraphFragment(
        toPublishedFlow(makeFlow("bus", BUS_STEPS)),
        { x: 0, y: 400 },
        taken
    );
    return { nodes: [...metro.nodes, ...bus.nodes], edges: [...metro.edges, ...bus.edges] };
};

/** A minimal but JSON-faithful config, enough for the loader's `meta` check. */
const config = {
    meta: { flowName: "consolidated", domain: "ONDC:TRV11" },
} as unknown as MockPlaygroundConfigV2Type;

const makeContent = (): StudioProjectContent => ({
    config,
    graph: consolidatedGraph(),
    journeys: [],
    helpers: "export const noop = () => {};\n",
});

describe("persist — serialization + round-trip (reuses the editor serializer/loader)", () => {
    it("serializes the consolidated draft into a Studio project file via the existing serializer", () => {
        const { file, text } = serializeConsolidation(makeContent());
        expect(file.kind).toBe(STUDIO_PROJECT_KIND);
        expect(typeof file.version).toBe("number");
        // `text` is exactly what the loader parses.
        expect(JSON.parse(text)).toEqual(file);
    });

    it("serialize → parse round-trips: the reconstructed draft equals the input", () => {
        const content = makeContent();
        expect(roundTripConsolidation(content)).toEqual(content);
    });

    it("parses persisted text back through the existing loader", () => {
        const content = makeContent();
        const { text } = serializeConsolidation(content);
        const parsed = parseConsolidation(text);
        expect(parsed.ok).toBe(true);
        if (parsed.ok) expect(parsed.content.graph).toEqual(content.graph);
    });

    it("reports a non-Studio file rather than throwing", () => {
        const parsed = parseConsolidation(JSON.stringify({ not: "a studio file" }));
        expect(parsed.ok).toBe(false);
    });
});

describe("persist — pluggable target seam", () => {
    it("routes the serialized payload through a mock target, which captures it", async () => {
        const content = makeContent();
        const target = createMemoryTarget();
        const result = await persistConsolidation(content, target);

        expect(target.saved).toHaveLength(1);
        // The mock received the SERIALIZED payload, not the raw content.
        expect(target.saved[0]?.file).toEqual(serializeConsolidation(content).file);
        expect(result).toEqual({
            targetId: "memory",
            status: "saved",
            location: "memory:memory",
            bytes: serializeConsolidation(content).text.length,
        });
    });

    it("is pluggable: two different targets can be swapped and capture independently", async () => {
        const content = makeContent();
        const local = createMemoryTarget("local", "Local download");
        const other = createMemoryTarget("other", "Other sink");

        const first = await persistConsolidation(content, local);
        expect(first.targetId).toBe("local");
        expect(local.saved).toHaveLength(1);
        expect(other.saved).toHaveLength(0);

        const second = await persistConsolidation(content, other);
        expect(second.targetId).toBe("other");
        expect(local.saved).toHaveLength(1); // untouched by the swap
        expect(other.saved).toHaveLength(1);
    });
});

describe("persist — GitHub / config-service stubs make NO request", () => {
    let fetchSpy: jest.Mock;

    beforeEach(() => {
        fetchSpy = jest.fn(() => {
            throw new Error("no network allowed in persist tests");
        });
        (globalThis as { fetch?: unknown }).fetch = fetchSpy;
    });

    afterEach(() => {
        delete (globalThis as { fetch?: unknown }).fetch;
    });

    it("computes a GitHub write location from github.ts conventions (no request)", () => {
        const location = githubWriteLocation({ domain: "ONDC:TRV11" });
        expect(location.repo).toBe(SPEC_REPO);
        expect(location.branch).toContain("trv11");
        expect(location.path).toContain("TRV11");
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("GitHub target is a stub: save rejects as a user-authorized step, with no fetch", async () => {
        const target = createGithubTarget({ domain: "ONDC:TRV11" });
        expect(target.location.repo).toBe(SPEC_REPO);
        await expect(persistConsolidation(makeContent(), target)).rejects.toThrow(
            /user-authorized step/
        );
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("config-service target is a stub: save returns pending, with no fetch", async () => {
        const target = createConfigServiceTarget({
            endpoint: "https://config.internal/consolidated",
        });
        const result = await persistConsolidation(makeContent(), target);
        expect(result.status).toBe("pending");
        expect(result.targetId).toBe("config-service");
        expect(result.location).toBe("https://config.internal/consolidated");
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
