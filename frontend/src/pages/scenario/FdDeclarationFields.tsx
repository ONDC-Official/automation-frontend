import { useEffect, useRef, useState } from "react";
import axios, { AxiosError } from "axios";
import { UseFormRegister, UseFormSetValue, UseFormWatch, FieldErrors } from "react-hook-form";
import { Button } from "@/components/Shadcn/Button/button";
import { INewSessionFormValues } from "@/pages/scenario/types";
import { FdDeclarationForm, blankDeclaration } from "@/pages/scenario/FdDeclarationForm";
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
    /** The workbench can play both sides of it (testing mode keeps only these). */
    selfPlayable?: boolean;
};

/** The form's subscriber URL asks for testing mode: the workbench plays both sides. */
export const isFdTestingUrl = (url: string | undefined) =>
    /^https?:\/\/testing\/?$/i.test((url ?? "").trim());
type Preview = {
    role?: string;
    findings: Finding[];
    plan: PlanEntry[];
    schemeIds?: Record<string, string>;
};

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
    const text = watch("fdDeclarationText");
    const testing = isFdTestingUrl(watch("subscriberUrl"));
    /** The last count was made on the investor_booking sample, because testing mode swaps the declaration. */
    const [swapped, setSwapped] = useState(false);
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
            | { participant?: { role?: string; subscriberId?: unknown } }
            | undefined;
        if (parsed?.participant?.role === role) return;
        if (text && text.trim() && !parsed) return; // invalid JSON: leave it for the JSON tab
        const sid =
            typeof parsed?.participant?.subscriberId === "string"
                ? parsed.participant.subscriberId
                : undefined;
        setValue("fdDeclarationText", JSON.stringify(blankDeclaration(role, sid), null, 2), {
            shouldValidate: !!parsed,
        });
    }, [role]);

    useEffect(() => {
        axios
            .get<{ data: Record<string, unknown> }>(
                `${import.meta.env.VITE_BACKEND_URL}/sessions/fd/declaration-samples`
            )
            .then((r) => setSamples(r.data.data ?? {}))
            .catch(() => setSamples({}));
    }, []);

    // Live flow count: a changed declaration, role or version is re-checked automatically after a
    // short pause, through the same preview call as "Check declaration" (the real generator; nothing
    // is stored). Only the latest answer is shown, so fast edits never show a stale count.
    const seq = useRef(0);
    useEffect(() => {
        const mine = ++seq.current;
        if (domain !== FD_DOMAIN || !role || !version) {
            setPreview(undefined);
            setRefusal(undefined);
            return;
        }
        const parsed = parseDeclaration(text);
        if (parsed.error) {
            setPreview(undefined);
            setRefusal({ message: parsed.error, findings: [] });
            return;
        }
        const t = setTimeout(() => {
            if (mine === seq.current) void check(mine);
        }, 600);
        return () => clearTimeout(t);
    }, [text, npType, version, domain, testing, samples]);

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

    const check = async (mine = ++seq.current) => {
        const parsed = parseDeclaration(text);
        if (parsed.error) {
            setRefusal({ message: parsed.error, findings: [] });
            return;
        }
        // Testing mode counts what the testing sessions will really get: the submit step
        // (pages/scenario/index.tsx onSubmit) uses an investor app's declaration for both sides,
        // and swaps any other declaration for the investor_booking sample.
        const declRole = (parsed.value as { participant?: { role?: string } })?.participant?.role;
        const swap = testing && declRole !== "INVESTOR_APP";
        const declaration = swap ? samples.investor_booking : parsed.value;
        if (swap && !declaration) return; // samples not loaded yet; the effect re-runs when they are
        setChecking(true);
        try {
            const r = await axios.post<{ data: Preview }>(
                `${import.meta.env.VITE_BACKEND_URL}/sessions/fd/preview`,
                {
                    domain,
                    version,
                    npType: testing ? "BAP" : fdNpType(npType),
                    declaration: withFdSubscriberId(declaration, watch("subscriberUrl")),
                }
            );
            if (mine !== seq.current) return; // a newer edit is already being checked
            setSwapped(swap);
            setPreview(r.data.data);
            setRefusal(undefined);
        } catch (e) {
            if (mine !== seq.current) return;
            const body = (e as AxiosError).response?.data as { message?: string } | undefined;
            setPreview(undefined);
            setRefusal({
                message: body?.message ?? "The declaration could not be checked",
                findings: findingsOf(body) ?? [],
            });
        } finally {
            if (mine === seq.current) setChecking(false);
        }
    };

    const runnable = preview?.plan.filter((p) => p.runnable) ?? [];
    const blocked = preview?.plan.filter((p) => !p.runnable) ?? [];
    // What the session will hold, and why the rest are left out (the session keeps runnable flows;
    // testing mode also needs the workbench to be able to play both sides: config-service
    // fdFlowgenService keeps `runnable && (!testing || selfPlayable)`).
    const inSession = runnable.filter((p) => !testing || p.selfPlayable);
    const needsOwnApp = testing ? runnable.filter((p) => !p.selfPlayable) : [];
    const byGroup = Object.entries(
        inSession.reduce<Record<string, number>>((acc, p) => {
            const g = p.group || "Other";
            acc[g] = (acc[g] ?? 0) + 1;
            return acc;
        }, {})
    );
    const errorCount = (refusal?.findings ?? []).filter((f) => f.level === "error").length;

    return (
        <div className="space-y-3 rounded-md border border-sky-200 bg-sky-50/40 p-4">
            <div>
                <div className="text-sm font-semibold text-gray-800">Capability declaration</div>
                <p className="text-xs text-gray-500">
                    FD flows are generated from what your {roleLabel(npType) || "app"} declares:
                    schemes, bounds, KYC methods, nomination and payment modes.
                </p>
            </div>

            {/* Live summary: stays in view while the long form is filled in. */}
            {role && version && (
                <div
                    data-testid="fd-flow-count"
                    aria-live="polite"
                    className="sticky top-[72px] z-20 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-sky-300 bg-white px-3 py-2 text-sm shadow-sm"
                >
                    {preview ? (
                        <>
                            <span className="font-semibold text-gray-900">
                                <span className="tabular-nums">{inSession.length}</span>{" "}
                                {testing
                                    ? "flows in each testing session"
                                    : "flows in your session"}
                            </span>
                            <span className="text-gray-600">
                                of <span className="tabular-nums">{preview.plan.length}</span>{" "}
                                generated
                            </span>
                            {needsOwnApp.length > 0 && (
                                <span className="text-sky-700">
                                    <span className="tabular-nums">{needsOwnApp.length}</span> need
                                    your own app
                                </span>
                            )}
                            {blocked.length > 0 && (
                                <span className="text-amber-700">
                                    <span className="tabular-nums">{blocked.length}</span> not yet
                                    runnable
                                </span>
                            )}
                            {byGroup.length > 0 && (
                                <span className="text-xs text-gray-500">
                                    {byGroup.map(([g, n]) => `${g} ${n}`).join(" · ")}
                                </span>
                            )}
                            {testing && (
                                <p
                                    className="w-full text-xs text-gray-600"
                                    data-testid="fd-testing-note"
                                >
                                    Testing mode (subscriber URL https://testing): the workbench
                                    plays both sides, so only flows it can play against itself are
                                    kept.
                                    {swapped && (
                                        <>
                                            {" "}
                                            <span className="font-medium text-sky-800">
                                                It uses the investor_booking sample, not this{" "}
                                                {roleLabel(npType) || "declaration"}: testing mode
                                                needs an investor app's declaration. To test this
                                                declaration, enter your app's subscriber URL.
                                            </span>
                                        </>
                                    )}
                                </p>
                            )}
                            {(needsOwnApp.length > 0 || blocked.length > 0) && (
                                <details className="w-full text-xs" data-testid="fd-why-fewer">
                                    <summary className="cursor-pointer text-gray-700">
                                        Why {inSession.length} and not {preview.plan.length}?
                                    </summary>
                                    <ul className="ml-4 mt-1 list-disc space-y-0.5 text-gray-700">
                                        {needsOwnApp.map((p) => (
                                            <li key={p.flowId}>
                                                {p.name}{" "}
                                                <span className="text-sky-700">
                                                    needs your own app: it checks how your app
                                                    reacts to a message the workbench sends on
                                                    purpose, so the workbench can&apos;t play both
                                                    sides
                                                </span>
                                            </li>
                                        ))}
                                        {blocked.map((p) => (
                                            <li key={p.flowId}>
                                                {p.name}{" "}
                                                <span className="text-amber-700">
                                                    not yet runnable on the workbench
                                                    {p.waitsOn?.length
                                                        ? `: waits on ${p.waitsOn.join(", ")}`
                                                        : ""}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                </details>
                            )}
                        </>
                    ) : refusal ? (
                        <span className="font-semibold text-red-700">
                            0 flows:{" "}
                            {errorCount > 0
                                ? `${errorCount} declaration error${errorCount > 1 ? "s" : ""}`
                                : refusal.message}
                        </span>
                    ) : (
                        <span className="text-gray-500">Counting flows…</span>
                    )}
                    {checking && <span className="text-xs text-gray-400">updating…</span>}
                </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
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
                {(!npType || !version) && (
                    <span className="text-xs text-gray-500">
                        select version and app type to check
                    </span>
                )}
            </div>

            <div className="flex gap-1" role="tablist" aria-label="Declaration input">
                {(["form", "json"] as const).map((m) => (
                    <button
                        key={m}
                        type="button"
                        role="tab"
                        aria-selected={mode === m}
                        onClick={() => setMode(m)}
                        className={`rounded-md border px-3 py-1 text-sm font-semibold ${
                            mode === m
                                ? "border-sky-600 bg-sky-600 text-white"
                                : "border-sky-600 bg-white text-sky-700"
                        }`}
                    >
                        {m === "form" ? "Form" : "JSON"}
                    </button>
                ))}
            </div>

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
                                setValue("fdDeclarationText", JSON.stringify(next, null, 2), {
                                    shouldValidate: true,
                                })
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
                <p className="text-xs text-red-600">{errors.fdDeclarationText.message}</p>
            )}

            {refusal && (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs">
                    <div className="font-semibold text-red-700">{refusal.message}</div>
                    <FindingList findings={refusal.findings} />
                </div>
            )}

            {preview && (
                <div className="space-y-2 rounded-md border border-green-200 bg-green-50 p-3 text-xs">
                    <div className="font-semibold text-green-800">
                        {inSession.length} of {preview.plan.length} flows{" "}
                        {testing ? "in each testing session" : "in the session"}
                        {preview.role ? ` for a ${preview.role}` : ""}
                        {swapped ? " (investor_booking sample)" : ""}
                    </div>
                    <FindingList findings={preview.findings} />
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
