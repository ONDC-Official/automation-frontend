import { act, renderHook } from "@testing-library/react";

import { useStudioGraph } from "@pages/protocol-studio/hooks/use-studio-graph";
import { planPairwiseMerge } from "@pages/protocol-studio/ui/editor/flows/merge/merge-apply";
import { initChoices, type MergedStep } from "@pages/protocol-studio/ui/editor/flows/merge/resolve";
import type { PairwiseMergeResult } from "@pages/protocol-studio/ui/editor/graph/pairwise-merge-panel";
import type { StudioEdge, StudioGraph, StudioNode } from "@pages/protocol-studio/ui/editor/types";

/**
 * R6 — the pure pairwise-merge planner, and the two-action apply through the
 * real {@link useStudioGraph}. The planner is tested hard (fresh unique id,
 * files/saveData = merged, midpoint, edge rewire / self-loop drop / de-dupe,
 * removeIds, input not mutated); the integration test drives the REAL graph
 * actions (addFragment → removeNodes) and checks the resulting graph and that
 * undo backs the merge out.
 */

/** A full StudioNode: every ActionFiles key set so the files overlay is visible. */
const node = (id: string, over: Partial<StudioNode> = {}): StudioNode => ({
    id,
    api: "on_search",
    owner: "BPP",
    kind: "callback",
    responseFor: "search",
    description: `node ${id}`,
    files: {
        generate: `${id}-gen`,
        validate: `${id}-val`,
        match: `${id}-match`,
        exit: `${id}-exit`,
        requirements: `${id}-req`,
        defaultPayload: `${id}-pay`,
        inputs: `${id}-in`,
    },
    codeLanguage: "javascript",
    saveData: { k: id },
    position: { x: 0, y: 0 },
    ...over,
});

let edgeSeq = 0;
const edge = (from: string, to: string, over: Partial<StudioEdge> = {}): StudioEdge => ({
    id: `seed-e${++edgeSeq}`,
    from,
    to,
    kind: "next",
    mandated: false,
    ...over,
});

const result = (aId: string, bId: string, merged: MergedStep = {}): PairwiseMergeResult => ({
    aId,
    bId,
    merged,
    choices: initChoices(),
});

describe("planPairwiseMerge — the new merged block", () => {
    it("builds one new node: fresh unique id, A's identity, midpoint, files/saveData = merged", () => {
        const graph: StudioGraph = {
            nodes: [
                node("on_search", { position: { x: 100, y: 200 } }),
                node("on_search_2", { position: { x: 300, y: 400 } }),
            ],
            edges: [],
        };
        const merged: MergedStep = {
            payload: "M-pay",
            inputs: "M-in",
            generate: "M-gen",
            validate: "M-val",
            saveData: { k: "M" },
        };

        const { newNode } = planPairwiseMerge(graph, result("on_search", "on_search_2", merged));

        // Fresh, unique id — collides with neither original nor anything on the graph.
        expect(newNode.id).not.toBe("on_search");
        expect(newNode.id).not.toBe("on_search_2");
        expect(["on_search", "on_search_2"]).not.toContain(newNode.id);
        // Identity is A's (A and B share owner/api/responseFor — the match key).
        expect(newNode.owner).toBe("BPP");
        expect(newNode.api).toBe("on_search");
        expect(newNode.responseFor).toBe("search");
        // Midpoint of A (100,200) and B (300,400).
        expect(newNode.position).toEqual({ x: 200, y: 300 });
        // The four merged scopes are overlaid; A's other files survive as template.
        expect(newNode.files.defaultPayload).toBe("M-pay");
        expect(newNode.files.inputs).toBe("M-in");
        expect(newNode.files.generate).toBe("M-gen");
        expect(newNode.files.validate).toBe("M-val");
        expect(newNode.files.match).toBe("on_search-match");
        expect(newNode.files.exit).toBe("on_search-exit");
        expect(newNode.files.requirements).toBe("on_search-req");
        // saveData equals the merge.
        expect(newNode.saveData).toEqual({ k: "M" });
    });

    it("drops saveData when the merge has none (so saveData equals the merge)", () => {
        const graph: StudioGraph = {
            nodes: [node("a", { saveData: { k: "a" } }), node("b")],
            edges: [],
        };
        // merged with no saveData: A had none picked through — the key is dropped.
        const { newNode } = planPairwiseMerge(graph, result("a", "b", { payload: "p" }));
        expect("saveData" in newNode).toBe(false);
        expect(newNode.saveData).toBeUndefined();
    });

    it("falls back to A for any merged scope the resolver left undefined", () => {
        const graph: StudioGraph = { nodes: [node("a"), node("b")], edges: [] };
        // An empty merge (nothing resolved) → every file is A's.
        const { newNode } = planPairwiseMerge(graph, result("a", "b", {}));
        expect(newNode.files.defaultPayload).toBe("a-pay");
        expect(newNode.files.inputs).toBe("a-in");
        expect(newNode.files.generate).toBe("a-gen");
        expect(newNode.files.validate).toBe("a-val");
    });

    it("gives a unique id even against a graph that already took the obvious one", () => {
        const graph: StudioGraph = {
            nodes: [node("a"), node("b"), node("a_2")],
            edges: [],
        };
        const { newNode } = planPairwiseMerge(graph, result("a", "b"));
        const ids = new Set(graph.nodes.map((n) => n.id));
        expect(ids.has(newNode.id)).toBe(false);
    });
});

describe("planPairwiseMerge — edge rewiring", () => {
    it("re-points a neighbour edge into A at the new node, with a fresh id and kind kept", () => {
        const graph: StudioGraph = {
            nodes: [node("up", { id: "up" }), node("a"), node("b")],
            edges: [edge("up", "a", { kind: "response" })],
        };
        const { newNode, edges } = planPairwiseMerge(graph, result("a", "b"));
        expect(edges).toHaveLength(1);
        expect(edges[0].from).toBe("up");
        expect(edges[0].to).toBe(newNode.id);
        expect(edges[0].kind).toBe("response");
        expect(edges[0].id).not.toBe("seed-e1"); // fresh id, not the original's
    });

    it("re-points an edge out of B at the new node", () => {
        const graph: StudioGraph = {
            nodes: [node("a"), node("b"), node("down", { id: "down" })],
            edges: [edge("b", "down")],
        };
        const { newNode, edges } = planPairwiseMerge(graph, result("a", "b"));
        expect(edges).toHaveLength(1);
        expect(edges[0].from).toBe(newNode.id);
        expect(edges[0].to).toBe("down");
    });

    it("preserves a branch edge's case when rewiring", () => {
        const graph: StudioGraph = {
            nodes: [node("dec", { id: "dec", kind: "decision" }), node("a"), node("b")],
            edges: [edge("dec", "a", { kind: "branch", case: "yes" })],
        };
        const { edges } = planPairwiseMerge(graph, result("a", "b"));
        expect(edges[0].kind).toBe("branch");
        expect(edges[0].case).toBe("yes");
    });

    it("drops an A↔B edge as a self-loop (never a wire from the new node to itself)", () => {
        const graph: StudioGraph = {
            nodes: [node("a"), node("b")],
            edges: [edge("a", "b"), edge("b", "a")],
        };
        const { edges } = planPairwiseMerge(graph, result("a", "b"));
        expect(edges).toHaveLength(0);
    });

    it("de-dupes two edges that collapse to the same (from, to, kind, case)", () => {
        const graph: StudioGraph = {
            nodes: [node("up", { id: "up" }), node("a"), node("b")],
            // up→a and up→b, same kind, both become up→new: one survives.
            edges: [edge("up", "a"), edge("up", "b")],
        };
        const { newNode, edges } = planPairwiseMerge(graph, result("a", "b"));
        expect(edges).toHaveLength(1);
        expect(edges[0].from).toBe("up");
        expect(edges[0].to).toBe(newNode.id);
    });

    it("keeps two edges that differ only by kind (not a true duplicate)", () => {
        const graph: StudioGraph = {
            nodes: [node("up", { id: "up" }), node("a"), node("b")],
            edges: [edge("up", "a", { kind: "next" }), edge("up", "b", { kind: "optional" })],
        };
        const { edges } = planPairwiseMerge(graph, result("a", "b"));
        expect(edges).toHaveLength(2);
    });

    it("leaves edges that touch neither original out of the plan", () => {
        const graph: StudioGraph = {
            nodes: [node("a"), node("b"), node("x", { id: "x" }), node("y", { id: "y" })],
            edges: [edge("x", "y"), edge("x", "a")],
        };
        const { edges } = planPairwiseMerge(graph, result("a", "b"));
        // Only the x→a edge is rewired; x→y is untouched and not in the plan.
        expect(edges).toHaveLength(1);
        expect(edges[0].to).not.toBe("y");
    });

    it("reports removeIds as [aId, bId]", () => {
        const graph: StudioGraph = { nodes: [node("a"), node("b")], edges: [] };
        expect(planPairwiseMerge(graph, result("a", "b")).removeIds).toEqual(["a", "b"]);
    });
});

describe("planPairwiseMerge — node pointer re-pointing", () => {
    it("lists another node's responseFor and resetOn that name a merged original", () => {
        const graph: StudioGraph = {
            nodes: [
                node("a"),
                node("b"),
                // A callback answering A, and a repeat-until that resets on B.
                node("cb", { id: "cb", responseFor: "a" }),
                node("poll", {
                    id: "poll",
                    responseFor: null,
                    repeat: { max: 5, resetOn: "b" },
                }),
            ],
            edges: [],
        };
        const { repoint } = planPairwiseMerge(graph, result("a", "b"));
        expect(repoint).toEqual([
            { nodeId: "cb", field: "responseFor" },
            { nodeId: "poll", field: "resetOn" },
        ]);
    });

    it("emits one entry per field for a node that points at the pair twice", () => {
        const graph: StudioGraph = {
            nodes: [
                node("a"),
                node("b"),
                node("both", {
                    id: "both",
                    responseFor: "a",
                    repeat: { max: "unbounded", resetOn: "b" },
                }),
            ],
            edges: [],
        };
        const { repoint } = planPairwiseMerge(graph, result("a", "b"));
        expect(repoint).toEqual([
            { nodeId: "both", field: "responseFor" },
            { nodeId: "both", field: "resetOn" },
        ]);
    });

    it("never lists A or B themselves, nor nodes pointing elsewhere", () => {
        const graph: StudioGraph = {
            nodes: [
                // A itself answers some outside request — not a self/pair pointer to list.
                node("a", { responseFor: "outside" }),
                node("b", { responseFor: "a" }), // B points at A, but B is removed anyway
                node("other", { id: "other", responseFor: "outside" }),
            ],
            edges: [],
        };
        expect(planPairwiseMerge(graph, result("a", "b")).repoint).toEqual([]);
    });

    it("drops the NEW node's own cloned pointers that would become self-references", () => {
        const graph: StudioGraph = {
            nodes: [
                // A answers B and repeats-resets on B: both collapse into the merged node.
                node("a", { responseFor: "b", repeat: { max: 3, resetOn: "b" } }),
                node("b"),
            ],
            edges: [],
        };
        const { newNode } = planPairwiseMerge(graph, result("a", "b"));
        expect(newNode.responseFor).toBeNull();
        expect(newNode.repeat).toEqual({ max: 3 }); // resetOn removed, rest of repeat kept
    });

    it("keeps the NEW node's pointers that name some other surviving node", () => {
        const graph: StudioGraph = {
            nodes: [
                node("a", { responseFor: "outside", repeat: { max: 3, resetOn: "outside" } }),
                node("b"),
            ],
            edges: [],
        };
        const { newNode } = planPairwiseMerge(graph, result("a", "b"));
        expect(newNode.responseFor).toBe("outside");
        expect(newNode.repeat).toEqual({ max: 3, resetOn: "outside" });
    });
});

describe("planPairwiseMerge — purity", () => {
    it("does not mutate the input graph, its nodes or its edges", () => {
        const graph: StudioGraph = {
            nodes: [
                node("a", { position: { x: 1, y: 2 } }),
                node("b", { position: { x: 3, y: 4 } }),
            ],
            edges: [edge("a", "b"), edge("b", "a")],
        };
        const before = JSON.parse(JSON.stringify(graph));
        planPairwiseMerge(graph, result("a", "b", { payload: "changed", saveData: { k: "z" } }));
        expect(JSON.parse(JSON.stringify(graph))).toEqual(before);
    });

    it("throws when a selected node is not on the graph (defensive invariant)", () => {
        const graph: StudioGraph = { nodes: [node("a")], edges: [] };
        expect(() => planPairwiseMerge(graph, result("a", "missing"))).toThrow(/both nodes/);
    });
});

describe("applyPairwiseMerge through the real graph actions", () => {
    it("adds the merged node + rewired edges and removes the pair, in two undoable steps", () => {
        const { result: hook } = renderHook(() => useStudioGraph());

        // Seed: up → a, up → b (dup), a ↔ b (self-loop), a → down.
        act(() =>
            hook.current.actions.addFragment({
                nodes: [
                    node("up", { id: "up", position: { x: 0, y: 0 } }),
                    node("a", { position: { x: 100, y: 0 } }),
                    node("b", { position: { x: 200, y: 0 } }),
                    node("down", { id: "down", position: { x: 300, y: 0 } }),
                ],
                edges: [edge("up", "a"), edge("up", "b"), edge("a", "b"), edge("a", "down")],
            })
        );

        const plan = planPairwiseMerge(hook.current.graph, result("a", "b", { payload: "M" }));

        // The exact two-action apply the editor runs.
        act(() => {
            hook.current.actions.addFragment({ nodes: [plan.newNode], edges: plan.edges });
            hook.current.actions.removeNodes(plan.removeIds);
        });

        const graph = hook.current.graph;
        const ids = graph.nodes.map((n) => n.id).sort();
        // A and B are gone; the new merged node replaces them.
        expect(ids).toEqual(["down", plan.newNode.id, "up"].sort());
        expect(graph.nodes.some((n) => n.id === "a" || n.id === "b")).toBe(false);

        // Every surviving edge touches the new node; none dangles at A or B; the
        // a↔b self-loop is gone; up→a / up→b collapsed to one.
        for (const e of graph.edges) {
            expect(e.from === "a" || e.to === "a" || e.from === "b" || e.to === "b").toBe(false);
            expect(e.from).not.toBe(e.to);
        }
        const wires = graph.edges.map((e) => `${e.from}→${e.to}`).sort();
        expect(wires).toEqual([`${plan.newNode.id}→down`, `up→${plan.newNode.id}`].sort());

        // Undo backs the merge out in two steps: removeNodes, then addFragment.
        act(() => hook.current.history.undo()); // un-remove the pair
        expect(hook.current.graph.nodes.some((n) => n.id === "a")).toBe(true);
        act(() => hook.current.history.undo()); // un-add the merged node
        expect(hook.current.graph.nodes.map((n) => n.id).sort()).toEqual(
            ["a", "b", "down", "up"].sort()
        );
        expect(hook.current.graph.nodes.some((n) => n.id === plan.newNode.id)).toBe(false);
    });

    it("re-points another node's responseFor/resetOn at the new node (not null), surviving undo", () => {
        const { result: hook } = renderHook(() => useStudioGraph());

        // Seed: a, b (the pair), a callback answering A, and a poller resetting on B.
        act(() =>
            hook.current.actions.addFragment({
                nodes: [
                    node("a", { position: { x: 0, y: 0 } }),
                    node("b", { position: { x: 100, y: 0 } }),
                    node("cb", { id: "cb", responseFor: "a", position: { x: 200, y: 0 } }),
                    node("poll", {
                        id: "poll",
                        responseFor: null,
                        repeat: { max: 5, resetOn: "b" },
                        position: { x: 300, y: 0 },
                    }),
                ],
                edges: [],
            })
        );

        const plan = planPairwiseMerge(hook.current.graph, result("a", "b"));
        expect(plan.repoint).toEqual([
            { nodeId: "cb", field: "responseFor" },
            { nodeId: "poll", field: "resetOn" },
        ]);

        // The exact apply the editor runs: add → re-point pointers → remove pair.
        act(() => {
            hook.current.actions.addFragment({ nodes: [plan.newNode], edges: plan.edges });
            for (const { nodeId, field } of plan.repoint) {
                if (field === "responseFor") {
                    hook.current.actions.updateNode(nodeId, { responseFor: plan.newNode.id });
                } else {
                    const n = hook.current.graph.nodes.find((x) => x.id === nodeId);
                    if (n?.repeat) {
                        hook.current.actions.updateNode(nodeId, {
                            repeat: { ...n.repeat, resetOn: plan.newNode.id },
                        });
                    }
                }
            }
            hook.current.actions.removeNodes(plan.removeIds);
        });

        // The pointers now name the merged node — NOT null (the integrity gap).
        const after = hook.current.graph.nodes;
        expect(after.find((n) => n.id === "cb")!.responseFor).toBe(plan.newNode.id);
        expect(after.find((n) => n.id === "poll")!.repeat).toEqual({
            max: 5,
            resetOn: plan.newNode.id,
        });

        // Undo backs out every step (removeNodes, the two updates, addFragment):
        // the originals return and the pointers name A / B again, never dropped.
        act(() => hook.current.history.undo()); // un-remove
        act(() => hook.current.history.undo()); // un-repoint resetOn
        act(() => hook.current.history.undo()); // un-repoint responseFor
        act(() => hook.current.history.undo()); // un-add
        const back = hook.current.graph.nodes;
        expect(back.find((n) => n.id === "cb")!.responseFor).toBe("a");
        expect(back.find((n) => n.id === "poll")!.repeat).toEqual({ max: 5, resetOn: "b" });
        expect(back.some((n) => n.id === plan.newNode.id)).toBe(false);
    });
});
