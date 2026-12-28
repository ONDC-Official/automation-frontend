// FLOWGEN (new file): the FD block of the new-session form.
//   Holds the declaration (form or raw JSON, samples, file upload), the "Check declaration" button
//   (POST /sessions/fd/preview → config-service, nothing stored) and the preview: runnable flows,
//   flows that need a real participant, flows not yet runnable and why, plus the findings.
//   The form itself (one input per capability) is FdDeclarationForm.tsx.
import { useEffect, useState } from "react";
import type { AxiosError } from "axios";
// The app's shared axios instance: backend base URL, credentials and login token already set.
import { axiosInstance } from "@services/apiClient";
import { UseFormRegister, UseFormSetValue, UseFormWatch, FieldErrors } from "react-hook-form";
import { Button } from "@/components/Shadcn/Button/button";
import { INewSessionFormValues } from "@/pages/scenario/types";
import { FdDeclarationForm, blankDeclaration } from "@/pages/scenario/FdDeclarationForm";
import {
    FdCompatibilityPreview,
    FdCounterpartyPanel,
} from "@/pages/scenario/FdCompatibilityPreview";
import {
    FD_DOMAIN,
    FD_ROLE_OPTIONS,
    fdNpType,
    fdRoleLabel,
    withFdSubscriberId,
} from "@/utils/fd-role";

export { FD_DOMAIN };

type Finding = { level: "error" | "warning"; scope: string; message: string };
type PlanEntry = {
    flowId: string;
    name: string;
    why?: string;
    type?: string;
    group?: string;
    runnable: boolean;
    waitsOn?: string[];
    /** The workbench can play it against itself (testing mode keeps only these). */
    selfPlayable?: boolean;
};
type Preview = {
    role?: string;
    findings: Finding[];
    plan: PlanEntry[];
    schemeIds?: Record<string, string>;
    /** Checked as a testing-mode session (https://testing) would generate its flows. */
    testing?: boolean;
    /** Testing mode replaced a non-investor declaration with the investor sample. */
    usedSample?: boolean;
    /** The declaration that was checked, for the compatibility preview. */
    declaration?: unknown;
    /** The declaration or the counterparty profile changed since this check. */
    stale?: boolean;
};

/** The form's testing mode: the workbench plays both sides (subscriber URL https://testing). */
export const isFdTestingUrl = (url: string | undefined): boolean =>
    ["https://testing", "http://testing"].includes((url ?? "").trim());

/** The role a testing-mode session generates for: the declaration's own (BAP investor app, BPP issuer). */
export function fdTestingNpType(declaration: unknown): "BAP" | "BPP" | undefined {
    const role = (declaration as { participant?: { role?: string } } | undefined)?.participant
        ?.role;
    return role === "INVESTOR_APP" ? "BAP" : role === "DEPOSIT_ISSUER" ? "BPP" : undefined;
}

/**
 * The declaration a testing-mode session generates from: both sides get the flows of the
 * declaration's role (an investor app's, or an issuer's on its own schemes); a declaration with
 * neither role is replaced by the investor sample.
 */
export async function fdTestingDeclaration(
    declaration: unknown
): Promise<{ declaration: unknown; usedSample: boolean }> {
    if (fdTestingNpType(declaration)) return { declaration, usedSample: false };
    const samples = await axiosInstance.get<{ data: Record<string, unknown> }>(
        `/sessions/fd/declaration-samples`
    );
    return { declaration: samples.data.data.investor_booking, usedSample: true };
}

/** The declaration text as JSON, or the parse error. */
export function parseDeclaration(text: string | undefined): { value?: unknown; error?: string } {
    if (!text || !text.trim()) return { error: "Paste or load the capability declaration (JSON)" };
    try {
        const value = JSON.parse(text);
        if (typeof value !== "object" || value === null || Array.isArray(value))
            return { error: "The declaration must be a JSON object" };
        return { value };
    } catch (e) {
        return { error: `Not valid JSON: ${(e as Error).message}` };
    }
}

/** Findings from an FD session or preview refusal (config service body), or undefined. */
export function findingsOf(body: unknown): Finding[] | undefined {
    const f = (body as { data?: { findings?: unknown } })?.data?.findings;
    return Array.isArray(f) ? (f as Finding[]) : undefined;
}

export { FD_ROLE_OPTIONS, fdNpType, fdRoleLabel };
const roleLabel = fdRoleLabel;

export const FdDeclarationFields = ({
    register,
    setValue,
    watch,
    errors,
}: {
    register: UseFormRegister<INewSessionFormValues>;
    setValue: UseFormSetValue<INewSessionFormValues>;
    watch: UseFormWatch<INewSessionFormValues>;
    errors: FieldErrors<INewSessionFormValues>;
}) => {
    const [samples, setSamples] = useState<Record<string, unknown>>({});
    const [preview, setPreview] = useState<Preview | undefined>();
    const [refusal, setRefusal] = useState<{ message: string; findings: Finding[] } | undefined>();
    const [checking, setChecking] = useState(false);
    const [mode, setMode] = useState<"form" | "json">("form");

    const domain = watch("domain");
    const version = watch("version");
    const npType = watch("npType");
    const testingUrl = isFdTestingUrl(watch("subscriberUrl"));
    const text = watch("fdDeclarationText");
    const role =
        fdNpType(npType) === "BPP"
            ? "DEPOSIT_ISSUER"
            : fdNpType(npType) === "BAP"
              ? "INVESTOR_APP"
              : undefined;

    // The declaration follows the app type chosen above: a new one starts blank for the role; a
    // declaration for the other role is swapped for this role's blank (keeping its subscriber id).
    useEffect(() => {
        if (!role) return;
        const parsed = parseDeclaration(text).value as
            | { participant?: { role?: string; subscriberId?: unknown }; counterparty?: unknown }
            | undefined;
        if (parsed?.participant?.role === role) return;
        if (text && text.trim() && !parsed) return; // invalid JSON: leave it for the JSON tab
        // An edited counterparty profile is for the other role: warn before it is discarded.
        const was = parsed?.participant?.role;
        if (
            parsed?.counterparty &&
            (was === "DEPOSIT_ISSUER" || was === "INVESTOR_APP") &&
            !window.confirm(
                "Changing the role starts a new declaration and discards your counterparty profile edits. Continue?"
            )
        ) {
            setValue("npType", was === "DEPOSIT_ISSUER" ? "Deposit Issuer" : "Investor App");
            return;
        }
        const sid =
            typeof parsed?.participant?.subscriberId === "string"
                ? parsed.participant.subscriberId
                : undefined;
        setValue("fdDeclarationText", JSON.stringify(blankDeclaration(role, sid), null, 2), {
            shouldValidate: !!parsed,
        });
    }, [role]); // runs on a role change only: text and setValue are read, not watched

    useEffect(() => {
        axiosInstance
            .get<{ data: Record<string, unknown> }>(`/sessions/fd/declaration-samples`)
            .then((r) => setSamples(r.data.data ?? {}))
            .catch(() => setSamples({}));
    }, []);

    // A changed declaration (or counterparty profile), role, version or testing mode (subscriber URL)
    // marks the last check out of date until it runs again.
    useEffect(() => {
        setPreview((p) => p && { ...p, stale: true });
        setRefusal(undefined);
    }, [text, npType, version, testingUrl]);

    const load = (value: unknown) => {
        // A sample or file names its own role: the app type follows it.
        const r = (value as { participant?: { role?: string } })?.participant?.role;
        if (r === "DEPOSIT_ISSUER" || r === "INVESTOR_APP")
            setValue("npType", r === "DEPOSIT_ISSUER" ? "Deposit Issuer" : "Investor App");
        setValue("fdDeclarationText", JSON.stringify(value, null, 2), { shouldValidate: true });
    };

    const onFile = async (file: File | undefined) => {
        if (!file) return;
        const t = await file.text();
        const parsed = parseDeclaration(t);
        if (parsed.value) load(parsed.value);
        else {
            setValue("fdDeclarationText", t, { shouldValidate: true });
            setMode("json");
        }
    };

    const check = async () => {
        const parsed = parseDeclaration(text);
        if (parsed.error) {
            setRefusal({ message: parsed.error, findings: [] });
            return;
        }
        setChecking(true);
        try {
            // Check exactly what the session will get: testing mode generates for the declaration's
            // own role and keeps only the flows the workbench can self-play.
            const subscriberUrl = watch("subscriberUrl");
            const testing = isFdTestingUrl(subscriberUrl);
            const t = testing
                ? await fdTestingDeclaration(parsed.value)
                : { declaration: parsed.value, usedSample: false };
            const r = await axiosInstance.post<{ data: Preview }>(`/sessions/fd/preview`, {
                domain,
                version,
                npType: testing ? fdTestingNpType(t.declaration) : fdNpType(npType),
                declaration: testing
                    ? t.declaration
                    : withFdSubscriberId(t.declaration, subscriberUrl),
            });
            setPreview({
                ...r.data.data,
                testing,
                usedSample: t.usedSample,
                declaration: t.declaration,
            });
            setRefusal(undefined);
        } catch (e) {
            const body = (e as AxiosError).response?.data as { message?: string } | undefined;
            setPreview(undefined);
            setRefusal({
                message: body?.message ?? "The declaration could not be checked",
                findings: findingsOf(body) ?? [],
            });
        } finally {
            setChecking(false);
        }
    };

    const inSession = (p: PlanEntry) =>
        p.runnable && (!preview?.testing || p.selfPlayable === true);
    const runnable = preview?.plan.filter(inSession) ?? [];
    const notInTesting = preview?.plan.filter((p) => p.runnable && !inSession(p)) ?? [];
    const blocked = preview?.plan.filter((p) => !p.runnable) ?? [];

    const tabClass = (on: boolean) =>
        `rounded-md border px-3 py-1 text-sm font-semibold ${
            on ? "border-sky-600 bg-sky-600 text-white" : "border-sky-600 bg-white text-sky-700"
        }`;

    return (
        // Spans both form columns: your declaration and the mock counterparty side by side, the check below.
        <div className="space-y-3 rounded-md border border-sky-200 bg-sky-50/40 p-4 sm:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-gray-500">
                    FD flows are generated from what your {roleLabel(npType) || "app"} declares,
                    tested against the mock counterparty on the right.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                    {(!npType || !version) && (
                        <span className="text-xs text-gray-500">
                            select version and app type to check
                        </span>
                    )}
                    {Object.keys(samples).length > 0 && (
                        <select
                            className="h-9 rounded-md border border-gray-300 bg-white px-2 text-sm"
                            value=""
                            onChange={(e) => e.target.value && load(samples[e.target.value])}
                        >
                            <option value="">Load a sample…</option>
                            {Object.keys(samples).map((k) => (
                                <option key={k} value={k}>
                                    {k}
                                </option>
                            ))}
                        </select>
                    )}
                    <label className="h-9 cursor-pointer rounded-md border border-gray-300 bg-white px-3 text-sm leading-9 hover:bg-gray-50">
                        Load file
                        <input
                            type="file"
                            accept="application/json,.json"
                            className="hidden"
                            onChange={(e) => {
                                void onFile(e.target.files?.[0]);
                                e.target.value = "";
                            }}
                        />
                    </label>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={checking || !npType || !version}
                        onClick={() => void check()}
                    >
                        {checking ? "Checking…" : "Check declaration"}
                    </Button>
                </div>
            </div>

            {testingUrl && (
                <div className="rounded-md border border-sky-300 bg-white p-2 text-xs text-gray-700">
                    <span className="font-semibold">Testing mode:</span> the workbench plays both
                    sides, no real server is used. Flows come from this {roleLabel(npType) || "app"}{" "}
                    declaration and two tabs open. Start each flow in the Investor App (BAP) tab
                    first.
                </div>
            )}

            <div className="grid items-start gap-4 lg:grid-cols-2">
                <div className="min-w-0 overflow-hidden rounded-md border border-sky-200 bg-white">
                    <div className="flex items-center justify-between gap-2 bg-sky-50 px-4 py-3">
                        <div>
                            <div className="text-sm font-semibold text-gray-800">
                                Your capability declaration
                            </div>
                            <div className="text-xs text-gray-500">
                                {roleLabel(npType) || "Select the app type"}
                            </div>
                        </div>
                        <div className="flex gap-1" role="tablist" aria-label="Declaration input">
                            {(["form", "json"] as const).map((m) => (
                                <button
                                    key={m}
                                    type="button"
                                    role="tab"
                                    aria-selected={mode === m}
                                    onClick={() => setMode(m)}
                                    className={tabClass(mode === m)}
                                >
                                    {m === "form" ? "Form" : "JSON"}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="space-y-3 p-4">
                        {mode === "form" &&
                            (() => {
                                if (!role)
                                    return (
                                        <p className="text-xs text-gray-500">
                                            Select the app type to fill the form.
                                        </p>
                                    );
                                const parsed = parseDeclaration(text);
                                if (parsed.error)
                                    return (
                                        <p className="text-xs text-red-600">
                                            {parsed.error}. Fix it in the JSON tab.
                                        </p>
                                    );
                                return (
                                    <FdDeclarationForm
                                        value={parsed.value as Record<string, unknown>}
                                        onChange={(next) =>
                                            setValue(
                                                "fdDeclarationText",
                                                JSON.stringify(next, null, 2),
                                                {
                                                    shouldValidate: true,
                                                }
                                            )
                                        }
                                    />
                                );
                            })()}

                        <textarea
                            hidden={mode !== "json"}
                            rows={12}
                            spellCheck={false}
                            placeholder='{ "participant": { … }, "schemes": [ … ] }'
                            className="w-full rounded-md border border-gray-300 bg-white p-2 font-mono text-xs"
                            {...register("fdDeclarationText", {
                                validate: (v) => {
                                    if (domain !== FD_DOMAIN) return true;
                                    const parsed = parseDeclaration(v);
                                    return parsed.error ?? true;
                                },
                            })}
                        />
                        {errors.fdDeclarationText?.message && (
                            <p className="text-xs text-red-600">
                                {errors.fdDeclarationText.message}
                            </p>
                        )}
                    </div>
                </div>

                <FdCounterpartyPanel
                    declaration={parseDeclaration(text).value}
                    onChange={(next) =>
                        setValue("fdDeclarationText", JSON.stringify(next, null, 2), {
                            shouldValidate: true,
                        })
                    }
                />
            </div>

            <div className="space-y-3">
                {refusal && (
                    <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs">
                        <div className="font-semibold text-red-700">{refusal.message}</div>
                        <FindingList findings={refusal.findings} />
                    </div>
                )}

                {preview?.stale && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                        <span className="font-semibold">Out of date:</span> the declaration or the
                        counterparty profile changed. Press Check declaration again.
                    </div>
                )}
                {preview && (
                    <div
                        className={`space-y-2 rounded-md border border-green-200 bg-green-50 p-3 text-xs ${preview.stale ? "opacity-50" : ""}`}
                    >
                        <div className="font-semibold text-green-800">
                            {runnable.length} of {preview.plan.length} flows runnable
                            {preview.role ? ` for a ${preview.role}` : ""}
                            {preview.testing ? " in testing mode" : ""}
                        </div>
                        {preview.usedSample && (
                            <div className="text-amber-700">
                                Testing mode generates both sides from an investor app&apos;s or a
                                deposit issuer&apos;s declaration. This one names neither role, so
                                the investor sample is used: these are the flows you will get.
                            </div>
                        )}
                        <FindingList findings={preview.findings} />
                        <FdCompatibilityPreview declaration={preview.declaration} />
                        <details>
                            <summary className="cursor-pointer text-gray-700">
                                Runnable flows ({runnable.length})
                            </summary>
                            <ul className="ml-4 list-disc">
                                {runnable.map((p) => (
                                    <li key={p.flowId} title={p.why}>
                                        {p.name} <span className="text-gray-400">{p.flowId}</span>
                                    </li>
                                ))}
                            </ul>
                        </details>
                        {notInTesting.length > 0 && (
                            <details>
                                <summary className="cursor-pointer text-gray-700">
                                    Need a real participant, not in testing mode (
                                    {notInTesting.length})
                                </summary>
                                <ul className="ml-4 list-disc">
                                    {notInTesting.map((p) => (
                                        <li key={p.flowId} title={p.why}>
                                            {p.name}{" "}
                                            <span className="text-gray-400">
                                                a side must deviate on purpose
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        )}
                        {blocked.length > 0 && (
                            <details>
                                <summary className="cursor-pointer text-gray-700">
                                    Not yet runnable on the workbench ({blocked.length})
                                </summary>
                                <ul className="ml-4 list-disc">
                                    {blocked.map((p) => (
                                        <li key={p.flowId} title={p.why}>
                                            {p.name}
                                            {p.waitsOn?.length ? (
                                                <span className="text-gray-400">
                                                    {" "}
                                                    waits on {p.waitsOn.join(", ")}
                                                </span>
                                            ) : null}
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export const FindingList = ({ findings }: { findings: Finding[] }) =>
    findings.length === 0 ? null : (
        <ul className="ml-4 mt-1 list-disc space-y-0.5">
            {findings.map((f, i) => (
                <li key={i} className={f.level === "error" ? "text-red-700" : "text-amber-700"}>
                    <span className="font-medium">{f.level}</span> {f.scope}: {f.message}
                </li>
            ))}
        </ul>
    );
