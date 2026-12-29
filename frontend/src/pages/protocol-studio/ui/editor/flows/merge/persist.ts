import {
    readStudioProjectFile,
    toStudioProjectFile,
    type StudioProjectContent,
    type StudioProjectFile,
} from "@pages/protocol-studio/persistence/project-file";
import { domainSlug, SPEC_REPO } from "@pages/protocol-studio/ui/editor/contracts/github";

/**
 * T11 — serialize the consolidated graph/draft and define a PLUGGABLE
 * persistence seam.
 *
 * Once a reviewer has consolidated the published v1 flows into one graph (T1–T10),
 * the result has to leave the editor: a downloaded project file, a write to the
 * specs repo on GitHub, a push to the config service. This module does the ONE
 * piece that is purely about the data:
 *
 *   1. SERIALIZE the consolidated draft into its persisted form, REUSING the
 *      editor's own serializer ({@link toStudioProjectFile} / the Studio project
 *      file), and prove a serialize → parse ROUND-TRIP with the existing loader
 *      ({@link readStudioProjectFile}).
 *   2. Route the serialized payload through a PLUGGABLE {@link PersistenceTarget},
 *      so the destination (local download / GitHub / config service) is never
 *      hard-coded — it is just a target that can be swapped.
 *
 * It is deliberately PURE: no DOM, no React, no store, and — importantly — NO
 * network and NO credentials. A real browser-download or network adapter is a
 * thin UI-layer wrapper around a target and lives OUTSIDE this module. The
 * GitHub / config-service targets here are clearly-marked STUBS: they compute
 * WHERE a write would land but perform no request. The actual write is a
 * separate, user-authorized step (the human chooses when and where to persist —
 * nothing here auto-persists).
 */

// ───────────────────────────── serialization ─────────────────────────────────

/**
 * The consolidated draft in its persisted form: the existing Studio project
 * file (structured) together with its canonical JSON text. `text` is exactly
 * what {@link readStudioProjectFile} parses, so the round-trip is text-faithful,
 * and is what a byte-oriented target (a download, a GitHub blob) writes.
 */
export interface SerializedConsolidation {
    /** The Studio project file, from the EXISTING {@link toStudioProjectFile}. */
    file: StudioProjectFile;
    /** `file` as canonical, pretty-printed JSON — the bytes a target persists. */
    text: string;
}

/**
 * Serializes a consolidated draft into its persisted form using the editor's
 * EXISTING serializer. Pure: given the same content it returns the same text.
 * The content is the same {@link StudioProjectContent} the local draft holds
 * (config + graph + journeys + helpers), so a consolidated graph is persisted
 * exactly the way any Studio draft is.
 */
export const serializeConsolidation = (content: StudioProjectContent): SerializedConsolidation => {
    const file = toStudioProjectFile(content);
    return { file, text: `${JSON.stringify(file, null, 2)}\n` };
};

/** The result of parsing persisted text back, from the EXISTING loader. */
export type ParseConsolidationResult =
    | { ok: true; content: StudioProjectContent }
    | { ok: false; error: string };

/**
 * Parses persisted text back into a consolidated draft, REUSING the editor's
 * existing loader ({@link readStudioProjectFile}) — the same checks, migration
 * and normalisation a downloaded project gets when it is re-opened.
 */
export const parseConsolidation = (text: string): ParseConsolidationResult =>
    readStudioProjectFile(text);

/**
 * Serialize → parse round-trip: serializes `content`, parses the text back
 * through the existing loader and returns the reconstructed draft. Throws if the
 * text the serializer produced cannot be re-read (it always should) — a loud
 * signal that the serializer and loader have drifted apart.
 *
 * The reconstructed draft is normalised exactly as any re-opened project is, so
 * for a draft already in today's shape (a freshly consolidated graph) it is deep
 * equal to the input — see the co-located test.
 */
export const roundTripConsolidation = (content: StudioProjectContent): StudioProjectContent => {
    const { text } = serializeConsolidation(content);
    const parsed = parseConsolidation(text);
    if (!parsed.ok) {
        throw new Error(`Consolidated draft did not round-trip: ${parsed.error}`);
    }
    return parsed.content;
};

// ─────────────────────────── the pluggable seam ──────────────────────────────

/**
 * The outcome of handing a payload to a {@link PersistenceTarget}.
 * - `saved`   — the target took the payload (a mock captured it; a real adapter
 *   would have written it).
 * - `pending` — a stub recorded WHERE the payload would go but performed no
 *   write, because the real write is a separate, user-authorized step.
 */
export interface PersistResult {
    /** The {@link PersistenceTarget.id} that handled (or declined) the save. */
    targetId: string;
    status: "saved" | "pending";
    /** A human-readable destination the payload was (or would be) written to. */
    location: string;
    /** The serialized text's length, a cheap confirmation the payload arrived. */
    bytes: number;
}

/**
 * A pluggable persistence destination. The consolidated draft is serialized once
 * (by {@link persistConsolidation}) and handed to a target's {@link save}; local
 * download, GitHub and the config service are all just targets, so the
 * destination is never hard-coded and can be swapped freely.
 *
 * A target MUST NOT be assumed to touch the network: the ones in this module do
 * not. A real network adapter is a thin wrapper that implements this interface
 * outside this (pure) module.
 */
export interface PersistenceTarget {
    /** Stable id, surfaced on {@link PersistResult.targetId}. */
    readonly id: string;
    /** Human label for a target picker. */
    readonly label: string;
    /** Persists (or, for a stub, declines to persist) the serialized payload. */
    save(payload: SerializedConsolidation): Promise<PersistResult>;
}

/**
 * The single entry point: serializes the consolidated draft (reusing the
 * existing serializer) and routes it through `target`. Swapping `target` is the
 * only thing that changes where the draft goes — the serialization is identical
 * for every destination. The trigger and the target are the reviewer's: this
 * never persists on its own.
 */
export const persistConsolidation = (
    content: StudioProjectContent,
    target: PersistenceTarget
): Promise<PersistResult> => target.save(serializeConsolidation(content));

// ───────────────────────── in-memory (mock) target ───────────────────────────

/**
 * An in-memory target: it captures every payload it is given and persists
 * nowhere. The default pluggable example, and what the tests assert against. No
 * network, no credentials, no IO.
 */
export interface MemoryPersistenceTarget extends PersistenceTarget {
    /** Every payload {@link PersistenceTarget.save} received, in call order. */
    readonly saved: SerializedConsolidation[];
}

/** Builds a fresh {@link MemoryPersistenceTarget}; each has its own capture log. */
export const createMemoryTarget = (
    id = "memory",
    label = "In-memory (mock)"
): MemoryPersistenceTarget => {
    const saved: SerializedConsolidation[] = [];
    return {
        id,
        label,
        saved,
        save(payload) {
            saved.push(payload);
            return Promise.resolve({
                targetId: id,
                status: "saved",
                location: `memory:${id}`,
                bytes: payload.text.length,
            });
        },
    };
};

// ──────────────────── GitHub target (STUB — no request) ───────────────────────

/** Where a GitHub write of the consolidated draft would land. */
export interface GithubWriteLocation {
    repo: string;
    branch: string;
    path: string;
}

/** Inputs for computing a {@link GithubWriteLocation}. */
export interface GithubTargetConfig {
    /** The protocol domain, e.g. `ONDC:TRV11`; its slug names the branch and path. */
    domain: string;
    /** The specs repo; defaults to the one `github.ts` reads from ({@link SPEC_REPO}). */
    repo?: string;
    /** The branch; defaults to a per-domain consolidation branch. */
    branch?: string;
    /** The path within the repo; defaults to a per-domain consolidated-config path. */
    path?: string;
}

/**
 * Computes WHERE a GitHub write would land, REUSING `github.ts`'s repo
 * ({@link SPEC_REPO}) and {@link domainSlug} conventions. Pure string
 * computation — it performs NO request and reads no credentials. The branch /
 * path defaults are illustrative; a real adapter (a user-authorized step) may
 * override any of them.
 */
export const githubWriteLocation = (config: GithubTargetConfig): GithubWriteLocation => {
    const slug = domainSlug(config.domain);
    return {
        repo: config.repo ?? SPEC_REPO,
        branch: config.branch ?? `studio-consolidated-${slug.toLowerCase()}`,
        path: config.path ?? `config/${slug}/consolidated.json`,
    };
};

const GITHUB_STUB_MESSAGE =
    "GitHub persistence is not wired — a real GitHub write is a separate, user-authorized step.";

/** A GitHub target plus the location it would write to (for a target picker). */
export interface GithubPersistenceTarget extends PersistenceTarget {
    readonly location: GithubWriteLocation;
}

/**
 * A pluggable GitHub target as a STUB. It computes the {@link GithubWriteLocation}
 * it would write to, but `save` throws instead of writing: there is no commit /
 * push path in the codebase, and a real write is a separate, user-authorized
 * step. No `fetch`, no credentials.
 *
 * // TODO(persist): real GitHub write is a separate, user-authorized step.
 */
export const createGithubTarget = (config: GithubTargetConfig): GithubPersistenceTarget => {
    const location = githubWriteLocation(config);
    return {
        id: "github",
        label: `GitHub ${location.repo}@${location.branch} · ${location.path}`,
        location,
        save() {
            // Deliberately no network write — see the TODO above.
            return Promise.reject(new Error(GITHUB_STUB_MESSAGE));
        },
    };
};

// ───────────────── config-service target (STUB — no request) ──────────────────

/** Inputs for the config-service stub target. */
export interface ConfigServiceTargetConfig {
    /** The endpoint a real adapter WOULD POST to; recorded for display, never fetched. */
    endpoint: string;
}

/**
 * A pluggable config-service target as a STUB. It records the endpoint it would
 * POST to and returns `{ status: "pending" }` WITHOUT a request — the real write
 * is a separate, user-authorized step. No `fetch`, no credentials.
 *
 * // TODO(persist): real config-service write is a separate, user-authorized step.
 */
export const createConfigServiceTarget = (
    config: ConfigServiceTargetConfig
): PersistenceTarget => ({
    id: "config-service",
    label: `Config service · ${config.endpoint}`,
    save(payload) {
        // Deliberately no network write — see the TODO above.
        return Promise.resolve({
            targetId: "config-service",
            status: "pending",
            location: config.endpoint,
            bytes: payload.text.length,
        });
    },
});
