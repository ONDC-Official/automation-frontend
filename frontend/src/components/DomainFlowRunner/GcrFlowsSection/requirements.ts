import type { IGcrFlowData } from "@/types/flow-types";

type GcrRole = IGcrFlowData["role"];

/**
 * What each case needs to pass, in the terms the evaluation uses.
 * Keep in step with automation-report-service/src/gcr/checks.ts.
 */

export interface ICaseRequirements {
    /** The calls of the case, in order. */
    sequence: string[];
    /** Every check the evaluation runs for the case. */
    checks: string[];
}

/** "GCR_B08A_PAGES_AUTO_TRUE" -> "B08A" */
export const caseKey = (flowId: string) => /^GCR_([SB]\d+[A-Z]?)_/.exec(flowId)?.[1] ?? "";

const SIGNED = "Every call you send has a valid `Authorization` signature header.";
const VALID =
    "Every call you send is ACKed by GCR: it passes the domain's schema and L1 rules (GCR's own rules for what GCR adds to `search`: `catalog_full` auto, feature discovery) and signature verification.";
const COMPLETE = "Every step of the case is completed in one run (same `context.transaction_id`).";

const sellerCatalogue = (id: IGcrFlowData, step = "on_search") => [
    `\`${step}\`: \`context.bap_id\` = \`${id.gcrSubscriberId}\` (GCR).`,
    `\`${step}\`: \`message.catalog["bpp/providers"]\` has at least one provider.`,
];

const ackSearch = 'Your sync response to `search` is `message.ack.status = "ACK"` with no `error`.';
const ackRejection =
    'Your sync response to `catalog_rejection` is `message.ack.status = "ACK"` with no `error`.';
const ackPages = (steps: string) =>
    `Your sync response to ${steps} is \`message.ack.status = "ACK"\` with no \`error\`.`;

const SELLER: Record<string, (id: IGcrFlowData) => ICaseRequirements> = {
    S01: (id) => ({
        sequence: [
            "GCR → you: `search` (full catalogue, `context.bap_id` = GCR, `X-Gateway-Authorization` header).",
            "You → GCR: `on_search` with the full catalogue.",
        ],
        checks: [ackSearch, ...sellerCatalogue(id)],
    }),
    S02: (id) => ({
        sequence: [
            "GCR → you: `search` (full catalogue).",
            "You → GCR: `on_search`, the generic catalogue.",
            "You → GCR: a second `on_search`, unsolicited (its own `message_id`, not the search's), the catalogue for the test buyer app.",
        ],
        checks: [
            ackSearch,
            ...sellerCatalogue(id),
            `Second \`on_search\`: \`context.bap_id\` = \`${id.testBuyerId}\` (test buyer app).`,
            'Second `on_search`: `message.catalog["bpp/providers"]` has at least one provider.',
            "`context.timestamp` of the second `on_search` is later than that of the generic one.",
        ],
    }),
    S03: (id) => ({
        sequence: [
            id.testing
                ? "The workbench skips the request a seller app would send to ask for this, and goes straight to the `search`."
                : `Start this case first. Then ask GCR to fetch your catalogue: \`POST ${id.pullUrl ?? "<on-demand pull URL>"}\` with the body \`{"city": ["std:080"], "domain": "<your domain>"}\`, signed with your key like any ONDC call.`,
            "GCR sends you a `search` for the full catalogue. If you asked for several cities, the workbench searches only the first.",
            "You reply with `on_search`, containing your full catalogue.",
        ],
        checks: id.testing
            ? [ackSearch, ...sellerCatalogue(id)]
            : [
                  "The pull request has an `Authorization` signature header whose `keyId` is the subscriber ID you entered when you started the case and that verifies against your registry key.",
                  "The pull request body has your `domain`. `city` is optional: one code, a list of codes, or `*` for all cities.",
                  ackSearch,
                  ...sellerCatalogue(id),
              ],
    }),
    S04: () => ({
        sequence: [
            'GCR → you: `search` with `message.intent.tags[catalog_inc]`, `mode = "start"`, `context.city = "*"`.',
        ],
        checks: [ackSearch],
    }),
    S05: (id) => ({
        sequence: [
            "GCR → you: incremental subscription `search` (`catalog_inc`, `mode = start`).",
            "You → GCR: incremental `on_search`, unsolicited (its own `message_id`), for a modified provider with a modified or added item.",
        ],
        checks: [
            ackSearch,
            ...sellerCatalogue(id, "on_search"),
            "`on_search`: at least one provider carries `items[]` (the modified or added item).",
        ],
    }),
    S06: (id) => ({
        sequence: [
            "Run S1 first: its catalogue is the baseline.",
            "GCR → you: incremental subscription `search` (`catalog_inc`, `mode = start`).",
            "You → GCR: incremental `on_search`, unsolicited (its own `message_id`), that adds a provider.",
        ],
        checks: [
            ackSearch,
            `\`on_search\`: \`context.bap_id\` = \`${id.gcrSubscriberId}\` (GCR).`,
            '`on_search`: `message.catalog["bpp/providers"]` has a provider `id` that was not in the `on_search` of your last S1 run.',
        ],
    }),
    S07: (id) => ({
        sequence: [
            "GCR → you: `search` (full catalogue).",
            "You → GCR: an `on_search` with a schema error, on purpose (for example leave out the provider `id`, which every retail domain requires).",
            "GCR → you: sync NACK with the schema error.",
            "You → GCR: a corrected, valid `on_search`.",
        ],
        checks: [
            ackSearch,
            "First `on_search`: GCR's sync response is a NACK (`error` present). If it is valid, the case fails.",
            "Second `on_search`: ACKed by GCR.",
            `Second \`on_search\`: \`context.bap_id\` = \`${id.gcrSubscriberId}\` (GCR), and \`message.catalog["bpp/providers"]\` has at least one provider.`,
            "`context.timestamp` of the valid `on_search` is later than that of the rejected one.",
        ],
    }),
    S08: (id) => ({
        sequence: [
            "GCR → you: `search` (full catalogue).",
            "You → GCR: `on_search` with the full catalogue.",
            "GCR → you: `catalog_rejection` with `context.bap_id` = GCR and its `errors[]`, in your domain's format.",
        ],
        checks: [ackSearch, ...sellerCatalogue(id), ackRejection],
    }),
    S09: (id) => ({
        sequence: [
            "GCR → you: `search` (full catalogue).",
            "You → GCR: `on_search` with the full catalogue.",
            `GCR → you: \`catalog_rejection\` relayed for a buyer app: \`context.bap_id\` = \`${id.testBuyerId}\`, signed by GCR in \`Authorization\` and \`X-Gateway-Authorization\` (the test buyer app has no registry entry of its own).`,
        ],
        checks: [ackSearch, ...sellerCatalogue(id), ackRejection],
    }),
};

const catalogFull = (auto?: "true" | "false") =>
    auto
        ? `\`search\`: \`message.intent.tags[catalog_full].list[auto].value\` = \`"${auto}"\`.`
        : '`search`: `message.intent.tags[catalog_full].list[auto].value` is `"true"` or `"false"`.';
const catalogInc = '`search`: `message.intent.tags[catalog_inc].list[mode].value` = `"start"`.';
const bppId = "`search`: `context.bpp_id` is set (the seller app whose catalogue you want).";

const BUYER: Record<string, (id: IGcrFlowData) => ICaseRequirements> = {
    B01: () => ({
        sequence: [
            "You → GCR: full-catalogue `search`.",
            "GCR → you: index `on_search`, then two catalogue pages (`on_search`), gzipped, signed by GCR.",
        ],
        checks: ["`search`: `context.city` is set.", ackPages("each of the index and both pages")],
    }),
    B02: () => ({
        sequence: ["You → GCR: incremental subscription `search`.", "GCR → you: sync ACK."],
        checks: [catalogInc],
    }),
    B03: () => ({
        sequence: [
            "You → GCR: incremental subscription `search`.",
            "GCR → you: incremental `on_search` on the same `context.transaction_id` (provider modified, item modified and added).",
        ],
        checks: [catalogInc, ackPages("the incremental `on_search`")],
    }),
    B04: () => ({
        sequence: [
            "You → GCR: full-catalogue `search`.",
            "GCR → you: `on_search` where one provider has no `locations` (a provider-level error).",
            "You → GCR: `catalog_rejection` naming that provider, in your domain's format.",
        ],
        checks: [
            ackPages("the `on_search`"),
            "`catalog_rejection`: `errors[]` is not empty, where your domain's spec puts it (`message.errors` or, in some specs, `errors` at the top).",
            "`catalog_rejection`: an entry of `errors[]` names the provider without locations, by `id` or in `path` (for example `message.catalog.bpp/providers[?(@.id=='P2')]`).",
        ],
    }),
    B06: (id) => ({
        sequence: [
            "You → GCR: `search` with the `catalog_full` tag.",
            `GCR → you: sync ACK with \`message.tags[bpps_notified]\` (\`bpp_id\` = \`${id.gcrSubscriberId}\`).`,
        ],
        checks: [catalogFull()],
    }),
    B07: () => ({
        sequence: [
            "You → GCR: `search` with `catalog_full`, `auto = false`.",
            "GCR → you: sync ACK with `bpps_notified`, then the index `on_search` (providers as `[{id}]` only).",
        ],
        checks: [catalogFull("false"), ackPages("the index `on_search`")],
    }),
    B08A: () => ({
        sequence: [
            "You → GCR: `search` with `catalog_full`, `auto = true`.",
            "GCR → you: the index `on_search`, then one unsolicited page per provider, each with a new `context.message_id`.",
        ],
        checks: [catalogFull("true"), ackPages("each of the index and both pages")],
    }),
    B08B: () => ({
        sequence: [
            "You → GCR: `search` for one provider from the index.",
            "GCR → you: `on_search` with that provider's catalogue.",
        ],
        checks: [
            bppId,
            "`search`: `message.intent.provider.id` is set.",
            "`search`: that provider `id` is one GCR returns in the `on_search` of this run.",
            ackPages("the `on_search`"),
        ],
    }),
    B09: () => ({
        sequence: [
            "You → GCR: `search` for one seller app.",
            "GCR → you: the index and the pages for that seller app only.",
        ],
        checks: [bppId, catalogFull("true"), ackPages("each of the index and both pages")],
    }),
    B10: () => ({
        sequence: ["You → GCR: feature-discovery `search`.", "GCR → you: sync ACK."],
        checks: [
            "`search`: `context.city` is absent.",
            "`search`: `message.intent.tags[bap_features]` is present with a non-empty `list`.",
        ],
    }),
};

/** Checks every case of a role shares. */
export const commonRequirements = (role: GcrRole): string[] => [
    COMPLETE,
    SIGNED,
    VALID,
    role === "seller"
        ? "S7 is the one exception: its first `on_search` must be NACKed."
        : 'Every call GCR sends you gets a sync `message.ack.status = "ACK"` with no `error`.',
];

export const requirementsFor = (flowId: string, gcr: IGcrFlowData): ICaseRequirements | null =>
    (gcr.role === "seller" ? SELLER : BUYER)[caseKey(flowId)]?.(gcr) ?? null;
