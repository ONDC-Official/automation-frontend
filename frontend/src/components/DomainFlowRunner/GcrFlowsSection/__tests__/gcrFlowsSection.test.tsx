import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GcrFlowsSection } from "@components/DomainFlowRunner/GcrFlowsSection";
import { splitGcrFlows } from "@components/DomainFlowRunner/utils/gcr-flows";
import type { Flow, IGcrFlowData } from "@/types/flow-types";
import type { SessionCache } from "@/types/session-types";

const gcrFlow = (caseId: string, extra = {}, gcr: Partial<IGcrFlowData> = {}): Flow =>
    ({
        id: `GCR_${caseId[0]}0${caseId.slice(1)}_X`,
        title: `${caseId} title`,
        meta: {
            case: caseId,
            order: Number(caseId.slice(1)),
            ...extra,
            gcr: {
                role: caseId.startsWith("S") ? "seller" : "buyer",
                gcrSubscriberId: "wb.example",
                gcrUrl: "https://wb.example/buyer",
                testBuyerId: "gcr-test-buyer.wb.example",
                pullUrl: "https://wb.example/pull",
                ...gcr,
            },
        },
    }) as unknown as Flow;

const S1 = gcrFlow("S1");
const S3 = gcrFlow("S3", { trigger: "NP_PULL" });

type RenderFlow = React.ComponentProps<typeof GcrFlowsSection>["renderFlow"];
type Slots = Parameters<RenderFlow>[1];

const setup = (props: Partial<React.ComponentProps<typeof GcrFlowsSection>> = {}) => {
    const slots: Record<string, Slots> = {};
    const section = (extra = {}) => (
        <GcrFlowsSection
            flows={[S1, S3]}
            activeFlow={null}
            renderFlow={(flow, slot) => {
                slots[flow.id] = slot;
                return (
                    <div key={flow.id}>
                        {flow.title} {slot.waitingHint}
                    </div>
                );
            }}
            {...props}
            {...extra}
        />
    );
    const view = render(section());
    return { ...view, slots, update: (extra: object) => view.rerender(section(extra)) };
};
const trigger = () => screen.getByRole("button", { name: /GCR compliance/ });

describe("splitGcrFlows", () => {
    const flowConfigs = Object.fromEntries(
        [{ id: "Discovery" } as Flow, S3, S1, gcrFlow("B1")].map((flow) => [flow.id, flow])
    );
    const ids = (npType: SessionCache["npType"]) => {
        const { own, counterpart } = splitGcrFlows({ flowConfigs, npType });
        return [own, counterpart].map((flows) => flows.map((flow) => flow.meta?.case));
    };

    it("puts the cases of the session's app first, in sheet order", () => {
        expect(ids("BPP")).toEqual([["S1", "S3"], ["B1"]]);
        expect(ids("BAP")).toEqual([["B1"], ["S1", "S3"]]);
    });
});

describe("GcrFlowsSection", () => {
    it("starts collapsed, opens on click and by itself when a case runs", async () => {
        const { update } = setup();
        expect(trigger()).toHaveAttribute("aria-expanded", "false");
        await userEvent.click(trigger());
        expect(trigger()).toHaveAttribute("aria-expanded", "true");
        await userEvent.click(trigger());
        update({ activeFlow: "Discovery" });
        expect(trigger()).toHaveAttribute("aria-expanded", "false");
        update({ activeFlow: S1.id });
        expect(trigger()).toHaveAttribute("aria-expanded", "true");
    });

    it("counts the cases whose steps are all done", () => {
        const { slots } = setup();
        expect(screen.getByText("0 of 2 completed")).toBeInTheDocument();
        act(() => {
            slots[S1.id].onPercentChange?.(S1.id, 100);
            slots[S3.id].onPercentChange?.(S3.id, 50);
        });
        expect(screen.getByText("1 of 2 completed")).toBeInTheDocument();
    });

    it("tells a seller app where to send its pull request, for that case only", () => {
        const { slots } = setup();
        expect(screen.getByText("POST https://wb.example/pull")).toBeInTheDocument();
        // also in the setup block, before the case is started
        expect(screen.getByText("On-demand pull URL (POST), for S3")).toBeInTheDocument();
        expect(screen.getByText("https://wb.example/pull")).toBeInTheDocument();
        expect(slots[S1.id].waitingHint).toBeUndefined();
    });

    it("lists the other tab's cases too in testing mode, without counting them", () => {
        const B1 = gcrFlow("B1", {}, { testing: true });
        const { slots, update } = setup({
            flows: [gcrFlow("S3", { trigger: "NP_PULL" }, { testing: true })],
            counterpartFlows: [B1],
        });
        expect(screen.getByText("Cases for the buyer app")).toBeInTheDocument();
        expect(screen.getByText("B1 title")).toBeInTheDocument();
        expect(screen.getByText("0 of 1 completed")).toBeInTheDocument();
        // the workbench sends the pull request itself
        expect(slots["GCR_S03_X"].waitingHint).toBeUndefined();
        update({ activeFlow: B1.id });
        expect(trigger()).toHaveAttribute("aria-expanded", "true");
    });

    it("puts the seller app's cases first in both tabs, linked to the other tab's session", () => {
        const testing = { testing: true };
        const s1 = gcrFlow("S1", {}, testing);
        const b1 = gcrFlow("B1", {}, testing);
        const order = () =>
            screen.getAllByText(/^[SB]1 title/).map((row) => row.textContent?.trim());

        const seller = setup({ flows: [s1], counterpartFlows: [b1], pairSessionId: "other" });
        expect(order()).toEqual(["S1 title", "B1 title"]);
        expect(seller.slots[s1.id].pairSessionId).toBe("other");
        expect(seller.slots[b1.id].pairSessionId).toBe("other");
        expect(screen.getByText(/it starts or stops in both/)).toBeInTheDocument();
        seller.unmount();

        setup({ flows: [b1], counterpartFlows: [s1] });
        expect(order()).toEqual(["S1 title", "B1 title"]);
        // sessions that are not linked are still started by hand
        expect(screen.getByText(/Start the same case in both tabs/)).toBeInTheDocument();
    });

    it("shows the setup before the session's first case, until it is confirmed", async () => {
        const { slots } = setup();
        const press = (flow: Flow) => {
            let answer!: Promise<boolean>;
            act(() => {
                answer = slots[flow.id].confirmStart!();
            });
            return answer;
        };
        const cancelled = press(S1);
        expect(screen.getByRole("dialog")).toHaveTextContent("https://wb.example/buyer");
        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        await expect(cancelled).resolves.toBe(false);

        const confirmed = press(S1);
        await userEvent.click(screen.getByRole("button", { name: "Continue" }));
        await expect(confirmed).resolves.toBe(true);
        await expect(press(S3)).resolves.toBe(true);
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("does not show the setup again when a case was started before", async () => {
        const { slots } = setup({ hasStarted: true });
        await expect(slots[S1.id].confirmStart!()).resolves.toBe(true);
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("shows one app's cases outside testing mode", () => {
        setup();
        expect(screen.queryByText(/^Cases for the/)).not.toBeInTheDocument();
    });

    it("is greyed out with the reason when the domain is not ready", () => {
        setup({ flows: [], unavailableReason: "its spec has no catalog_rejection yet" });
        expect(screen.getByText(/its spec has no catalog_rejection yet/)).toBeInTheDocument();
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });

    it("shows nothing for other domains", () => {
        const { container } = setup({ flows: [] });
        expect(container).toBeEmptyDOMElement();
    });
});
