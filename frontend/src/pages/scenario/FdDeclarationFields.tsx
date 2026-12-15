import { useEffect, useState } from "react";
import axios, { AxiosError } from "axios";
import { UseFormRegister, UseFormSetValue, UseFormWatch, FieldErrors } from "react-hook-form";
import { Button } from "@/components/Shadcn/Button/button";
import { TextField } from "@/components/Shadcn/TextField";
import { INewSessionFormValues } from "@/pages/scenario/types";
import { FdDeclarationForm, blankDeclaration } from "@/pages/scenario/FdDeclarationForm";
import { FD_DOMAIN, FD_ROLE_OPTIONS, fdNpType, fdRoleLabel } from "@/utils/fd-role";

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
};
type Preview = { role?: string; findings: Finding[]; plan: PlanEntry[]; schemeIds?: Record<string, string> };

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
    const subscriberId = watch("subscriberId");
    const role = fdNpType(npType) === "BPP" ? "DEPOSIT_ISSUER" : fdNpType(npType) === "BAP" ? "INVESTOR_APP" : undefined;

    // The declaration follows the app type and subscriber id chosen above: a new one starts blank
    // for the role; an existing one gets its participant.role and subscriberId kept in step.
    useEffect(() => {
        if (!role) return;
        if (!text || !text.trim()) {
            setValue("fdDeclarationText", JSON.stringify(blankDeclaration(role, subscriberId?.trim()), null, 2));
            return;
        }
        const parsed = parseDeclaration(text).value as Record<string, any> | undefined;
        if (!parsed) return;
        const p = parsed.participant ?? {};
        const sid = subscriberId?.trim();
        if (p.role === role && (!sid || p.subscriberId === sid)) return;
        if (p.role !== role) {
            // Another role: the role's own blank, so no issuer schemes linger on an investor app.
            setValue("fdDeclarationText", JSON.stringify(blankDeclaration(role, sid), null, 2), { shouldValidate: true });
            return;
        }
        parsed.participant = { ...p, ...(sid ? { subscriberId: sid } : {}) };
        setValue("fdDeclarationText", JSON.stringify(parsed, null, 2), { shouldValidate: true });
    }, [role, subscriberId]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        axios
            .get<{ data: Record<string, unknown> }>(
                `${import.meta.env.VITE_BACKEND_URL}/sessions/fd/declaration-samples`
            )
            .then((r) => setSamples(r.data.data ?? {}))
            .catch(() => setSamples({}));
    }, []);

    // A changed declaration or role makes the last check stale.
    useEffect(() => {
        setPreview(undefined);
        setRefusal(undefined);
    }, [text, npType, version]);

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
            const r = await axios.post<{ data: Preview }>(
                `${import.meta.env.VITE_BACKEND_URL}/sessions/fd/preview`,
                { domain, version, npType: fdNpType(npType), declaration: parsed.value }
            );
            setPreview(r.data.data);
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

    const runnable = preview?.plan.filter((p) => p.runnable) ?? [];
    const blocked = preview?.plan.filter((p) => !p.runnable) ?? [];

    return (
        <div className="space-y-3 rounded-md border border-sky-200 bg-sky-50/40 p-4">
            <div>
                <div className="text-sm font-semibold text-gray-800">Capability declaration</div>
                <p className="text-xs text-gray-500">
                    FD flows are generated from what your {roleLabel(npType) || "app"} declares:
                    schemes, bounds, KYC methods, nomination and payment modes.
                </p>
            </div>

            <TextField
                label="Enter Subscriber Id"
                required
                placeholder="your.subscriber.id"
                error={errors.subscriberId?.message}
                {...register("subscriberId", {
                    validate: (v) =>
                        domain !== FD_DOMAIN || !!v?.trim() || "Field required for FD",
                })}
            />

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
                    <span className="text-xs text-gray-500">select version and app type to check</span>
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
                            mode === m ? "border-sky-600 bg-sky-600 text-white" : "border-sky-600 bg-white text-sky-700"
                        }`}
                    >
                        {m === "form" ? "Form" : "JSON"}
                    </button>
                ))}
            </div>

            {mode === "form" &&
                (() => {
                    if (!role) return <p className="text-xs text-gray-500">Select the app type to fill the form.</p>;
                    const parsed = parseDeclaration(text);
                    if (parsed.error)
                        return <p className="text-xs text-red-600">{parsed.error}. Fix it in the JSON tab.</p>;
                    return (
                        <FdDeclarationForm
                            value={parsed.value as Record<string, unknown>}
                            onChange={(next) =>
                                setValue("fdDeclarationText", JSON.stringify(next, null, 2), { shouldValidate: true })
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
                    validate: (v) => domain !== FD_DOMAIN || (parseDeclaration(v).error ?? true),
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
                        {runnable.length} of {preview.plan.length} flows runnable
                        {preview.role ? ` for a ${preview.role}` : ""}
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
