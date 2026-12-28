/* eslint-disable @typescript-eslint/no-explicit-any -- the declaration is free-form JSON, read
   field by field; its shape is checked by the config service, not here (as in FdDeclarationForm). */
// FLOWGEN (new file): the counterparty profile panel and the compatibility preview under "Check declaration" (capability mapping FR-2):
//   your declaration against the mock counterparty, per scheme. The counterparty is the declaration's
//   optional `counterparty` key; without it the mock copies you, as fd-contract facts.ts builds it.
import { useEffect, useState } from "react";
import { ACTIVE, GRP, KY, PY, SV, chipCls, type Opt } from "@/pages/scenario/FdDeclarationForm";

type Caps = { groups: string[]; kyc: string[]; pay: string[]; svc: string[] };
export type CompatRow = {
    label: string;
    you: boolean;
    them: boolean;
    scheme: string;
    result: string;
};
export type CompatScheme = { id: string; rows: CompatRow[]; noBooking?: string };

const arr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const caps = (groups: unknown, c: any): Caps => ({
    groups: arr(groups),
    kyc: arr(c?.kycMethodsAccepted),
    pay: arr(c?.paymentModesAccepted),
    svc: arr(c?.servicingActionsSupported),
});
const uniq = (...a: string[][]) => [...new Set(a.flat())];
const WORDS: Record<string, string> = { CKYC_LOOKUP: "CKYC lookup", UPI: "UPI", IMPS: "IMPS" };
const word = (v: string) => WORDS[v] ?? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, " ");

/** Both sides: you, the mock counterparty, and the schemes a booking runs on (fd-contract facts.ts). */
export function sides(decl: any) {
    const P = decl?.participant ?? {};
    const issuer = P.role === "DEPOSIT_ISSUER";
    const declared = (decl?.schemes ?? []).map((s: any) => ({
        id: String(s?.schemeId ?? "?"),
        c: caps(P.actionGroups, s?.capabilities),
    }));
    const you: Caps = issuer
        ? {
              groups: arr(P.actionGroups),
              ...(["kyc", "pay", "svc"] as const).reduce(
                  (o, k) => ({ ...o, [k]: uniq(...declared.map((s: any) => s.c[k])) }),
                  {} as Omit<Caps, "groups">
              ),
          }
        : caps(P.actionGroups, P.capabilities);
    const cp = decl?.counterparty;
    const them: Caps = cp ? caps(cp.actionGroups, cp.capabilities) : you;
    // An investor app's mock issuer accepts what both sides declare (fd-contract facts.ts), on
    // schemes M-1 (all), M-2 (no servicing), M-R (restricted: first KYC method and payment mode).
    const common = (k: "kyc" | "pay" | "svc") => you[k].filter((v) => them[k].includes(v));
    const m1: Caps = {
        groups: them.groups,
        kyc: common("kyc"),
        pay: common("pay"),
        svc: them.groups.includes("SERVICING") ? common("svc") : [],
    };
    const schemes: { id: string; c: Caps }[] = issuer
        ? declared
        : [
              { id: "M-1", c: m1 },
              { id: "M-2", c: { ...m1, svc: [] } },
              {
                  id: "M-R",
                  c: { ...m1, kyc: m1.kyc.slice(0, 1), pay: m1.pay.slice(0, 1), svc: [] },
              },
          ];
    return { issuer, you, them, schemes };
}

/** Rows per scheme, by the matching rules: an option is usable when the investor, the issuer and the scheme all declare it. */
export function compatibility(decl: any): CompatScheme[] {
    const { issuer, you, them, schemes } = sides(decl);
    const inv = issuer ? them : you;
    const iss = issuer ? you : them;
    const result = (i: boolean, s: boolean) =>
        i && s
            ? "Normal flow"
            : i
              ? issuer
                  ? "Issuer must refuse it"
                  : "App must not send it"
              : s
                ? issuer
                    ? "Not covered"
                    : "Not used"
                : "No flow";
    return schemes.map(({ id, c }) => {
        const svcOn = inv.groups.includes("SERVICING") && iss.groups.includes("SERVICING");
        const rows: CompatRow[] = [];
        for (const [k, kind] of [
            ["kyc", "KYC method"],
            ["pay", "payment mode"],
            ["svc", "servicing action"],
        ] as const)
            for (const v of uniq(you[k], them[k], c[k])) {
                const usable = k !== "svc" || svcOn;
                rows.push({
                    label: `${word(v)} ${kind}`,
                    you: you[k].includes(v),
                    them: them[k].includes(v),
                    scheme: c[k].includes(v) ? "Yes" : "No",
                    result: !usable
                        ? "Not used"
                        : !inv[k].includes(v) && iss[k].includes(v)
                          ? result(false, true)
                          : result(inv[k].includes(v), iss[k].includes(v) && c[k].includes(v)),
                });
            }
        for (const g of uniq(you.groups, them.groups))
            rows.push({
                label: `${word(g)} action group`,
                you: you.groups.includes(g),
                them: them.groups.includes(g),
                scheme: "All",
                result: result(inv.groups.includes(g), iss.groups.includes(g)),
            });
        const none = (["kyc", "pay"] as const).find(
            (k) => !inv[k].some((v) => iss[k].includes(v) && c[k].includes(v))
        );
        return {
            id,
            rows,
            noBooking: none && (none === "kyc" ? "kycMethodsAccepted" : "paymentModesAccepted"),
        };
    });
}

const TONE: Record<string, string> = {
    "Normal flow": "bg-green-100 text-green-800",
    "App must not send it": "bg-amber-100 text-amber-800",
    "Issuer must refuse it": "bg-amber-100 text-amber-800",
};

export const FdCompatibilityPreview = ({ declaration }: { declaration: unknown }) => {
    const schemes = compatibility(declaration);
    const [at, setAt] = useState(0);
    const s = schemes[Math.min(at, schemes.length - 1)];
    if (!s) return null;
    return (
        <div className="space-y-2 rounded-md border border-gray-200 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div className="font-semibold text-gray-800">Compatibility preview</div>
                    <div className="text-gray-500">
                        You against the mock counterparty. Differences are allowed: they decide
                        which flows you get.
                    </div>
                </div>
                <div className="flex gap-1" role="tablist" aria-label="Scheme">
                    {schemes.map((x, i) => (
                        <button
                            key={x.id}
                            type="button"
                            role="tab"
                            aria-selected={x === s}
                            onClick={() => setAt(i)}
                            className={`rounded-md border px-2 py-1 ${x === s ? "border-sky-600 bg-sky-50 font-semibold" : "border-gray-300"}`}
                        >
                            Scheme {x.id}
                        </button>
                    ))}
                </div>
            </div>
            {s.noBooking && (
                <div className="text-amber-700">
                    No bookable flow for this scheme: no common value in {s.noBooking}.
                </div>
            )}
            <table className="w-full text-left">
                <thead className="text-gray-500">
                    <tr>
                        <th className="py-1">Capability</th>
                        <th>You</th>
                        <th>Counterparty</th>
                        <th>Scheme</th>
                        <th>Expected result</th>
                    </tr>
                </thead>
                <tbody>
                    {s.rows.map((r) => (
                        <tr key={r.label} className="border-t border-gray-100">
                            <td className="py-1">{r.label}</td>
                            <td>{r.you ? "Yes" : "No"}</td>
                            <td>{r.them ? "Yes" : "No"}</td>
                            <td>{r.scheme}</td>
                            <td>
                                <span
                                    className={`rounded px-1.5 py-0.5 ${TONE[r.result] ?? "bg-gray-100 text-gray-700"}`}
                                >
                                    {r.result}
                                </span>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
};

/** The mock issuer's own scheme rules (fd-contract facts.ts, investor-app branch): they decide the booking steps. */
const MOCK_RULES: Record<string, [string, string][]> = {
    "M-1": [
        ["Video KYC", "After funding, within 2 business days"],
        ["Maturity", "Renew principal, Credit to account"],
        ["Nominees", "Up to 3, simultaneous or successive"],
        ["Auto-renewal", "Yes"],
        ["Extra", "KYC waiver up to ₹50,000; Address line 1 at most 40 characters"],
    ],
    "M-2": [
        ["Video KYC", "Before funding"],
        ["Maturity", "Credit to account"],
        ["Nominees", "Up to 2, simultaneous"],
        ["Auto-renewal", "No"],
    ],
    "M-R": [
        ["Video KYC", "Not required"],
        ["Maturity", "Credit to account"],
        ["Nominees", "1"],
        ["Auto-renewal", "No"],
        ["Extra", "Restricted on purpose: first KYC method and payment mode only"],
    ],
};
const Part = ({
    title,
    field,
    children,
}: {
    title: string;
    field: string;
    children: React.ReactNode;
}) => (
    <div className="mb-3">
        <div className="mb-1 text-sm font-semibold text-gray-800">
            {title} <code className="text-[11px] font-normal text-gray-500">{field}</code>
        </div>
        {children}
    </div>
);

type Cp = { actionGroups: string[]; capabilities: Record<string, unknown> };
const PRESETS = ["Same as mine", "Partly different", "No common option"] as const;

/** Why Partly different can't be built (FR-1 AC3), or undefined when it can. */
export const partlyBlocked = (you: Caps): string | undefined =>
    you.kyc.length <= 1 && you.pay.length <= 1 && you.svc.length === 0
        ? "Needs two KYC methods, two payment modes or a servicing action, so one can differ while a booking still runs."
        : undefined;

/** The three starting profiles for the mock counterparty, built from your own declaration. */
export function counterpartyPreset(you: Caps, etb: boolean, name: string): Cp | undefined {
    if (name === "Same as mine") return undefined;
    if (name === "Partly different" && partlyBlocked(you)) return undefined;
    const other = (items: Opt[], mine: string[]) =>
        ACTIVE(items)
            .map(([v]) => v)
            .filter((v) => !mine.includes(v));
    // Partly different removes at least one of your options and keeps a KYC method and a payment
    // mode in common: your last one where you have two or more (else a servicing action), plus one
    // you don't have.
    const single = you.kyc.length <= 1 && you.pay.length <= 1;
    const partly = (items: Opt[], mine: string[], drop: boolean) => [
        ...(drop ? mine.slice(0, -1) : mine),
        ...other(items, mine).slice(0, 1),
    ];
    const P = name === "Partly different";
    return {
        actionGroups: [...you.groups],
        capabilities: {
            kycMethodsAccepted: P ? partly(KY, you.kyc, you.kyc.length > 1) : other(KY, you.kyc),
            paymentModesAccepted: P ? partly(PY, you.pay, you.pay.length > 1) : other(PY, you.pay),
            servicingActionsSupported: P
                ? partly(SV, you.svc, you.svc.length > 1 || (single && you.svc.length > 0))
                : other(SV, you.svc),
            etbCheckSupported: P ? false : etb,
        },
    };
}

const EditChips = ({
    items,
    on,
    onToggle,
}: {
    items: Opt[];
    on: string[];
    onToggle?: (v: string) => void;
}) => (
    <div className="flex flex-wrap gap-1.5">
        {ACTIVE(items).map(([v, t]) => (
            <label
                key={v}
                className={`${chipCls(on.includes(v), false)} ${onToggle ? "" : "cursor-default"}`}
            >
                <input
                    type="checkbox"
                    className="accent-sky-600"
                    checked={on.includes(v)}
                    disabled={!onToggle}
                    onChange={() => onToggle?.(v)}
                />
                {t}
            </label>
        ))}
    </div>
);

/**
 * "Counterparty profile (mock)" beside your declaration: a preset or your own edits, kept as the
 * declaration's `counterparty` key, which the flow generator reads. An investor app gets the mock
 * issuer's profile; a deposit issuer the mock investor's (its action groups follow yours).
 */
export const FdCounterpartyPanel = ({
    declaration,
    onChange,
}: {
    declaration: unknown;
    onChange?: (next: unknown) => void;
}) => {
    const [at, setAt] = useState(0);
    const [view, setView] = useState<"form" | "json">("form");
    const [json, setJson] = useState("");
    const [jsonError, setJsonError] = useState("");
    const d = (declaration ?? {}) as any;
    const P = d.participant ?? {};
    const issuer = P.role === "DEPOSIT_ISSUER";
    const known = issuer || P.role === "INVESTOR_APP";
    const S = sides(d);
    const etb = P.capabilities?.etbCheckSupported === true;
    const cp: Cp | undefined = d.counterparty;
    const editable = !!onChange;
    const preset = !cp
        ? "Same as mine"
        : (PRESETS.find(
              (n) => JSON.stringify(counterpartyPreset(S.you, etb, n)) === JSON.stringify(cp)
          ) ?? "Custom");
    const save = (next: Cp | undefined) => {
        const out = { ...d };
        if (next) out.counterparty = next;
        else delete out.counterparty;
        onChange?.(out);
    };
    const current: Cp = cp ?? {
        actionGroups: [...S.you.groups],
        capabilities: {
            kycMethodsAccepted: [...S.you.kyc],
            paymentModesAccepted: [...S.you.pay],
            servicingActionsSupported: [...S.you.svc],
            etbCheckSupported: etb,
        },
    };
    // The JSON view shows the profile as kept in the declaration (empty means Same as mine).
    const cpText = cp ? JSON.stringify(cp, null, 2) : "";
    useEffect(() => {
        setJson(cpText);
        setJsonError("");
    }, [cpText]);
    const blocked = partlyBlocked(S.you);
    const toggle = (key: string) =>
        editable
            ? (v: string) => {
                  const next: Cp = JSON.parse(JSON.stringify(current));
                  const list =
                      key === "actionGroups" ? next.actionGroups : arr(next.capabilities[key]);
                  const out = list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
                  if (key === "actionGroups") next.actionGroups = out;
                  else next.capabilities[key] = out;
                  save(next);
              }
            : undefined;
    // An investor app meets the mock issuer's schemes; an issuer meets one mock investor (no schemes).
    const schemes = issuer ? [] : S.schemes;
    const sc = schemes[Math.min(at, schemes.length - 1)];
    const id = sc?.id;
    const none = !issuer && (!sc?.c.kyc.length || !sc?.c.pay.length);
    return (
        <div className="min-w-0 overflow-hidden rounded-md border border-slate-300 bg-white lg:sticky lg:top-20">
            <div className="flex items-center justify-between gap-2 bg-slate-100 px-4 py-3">
                <div>
                    <div className="text-sm font-semibold text-gray-800">
                        Counterparty profile (mock)
                    </div>
                    <div className="text-xs text-gray-500">
                        {!known
                            ? "Select the app type"
                            : issuer
                              ? "Investor App"
                              : "Deposit Issuer"}
                    </div>
                </div>
                {known && editable && (
                    <div className="flex gap-1" role="tablist" aria-label="Counterparty input">
                        {(["form", "json"] as const).map((m) => (
                            <button
                                key={m}
                                type="button"
                                role="tab"
                                aria-selected={view === m}
                                onClick={() => setView(m)}
                                className={`rounded-md border border-sky-600 px-3 py-1 text-sm font-semibold ${
                                    view === m ? "bg-sky-600 text-white" : "bg-white text-sky-700"
                                }`}
                            >
                                {m === "form" ? "Form" : "JSON"}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            {known && view === "json" && (
                <div className="space-y-2 p-4 text-xs">
                    <p className="text-gray-500">
                        The <code>counterparty</code> key of your declaration: actionGroups and
                        capabilities (kycMethodsAccepted, paymentModesAccepted,
                        servicingActionsSupported, etbCheckSupported). Empty means Same as mine.
                    </p>
                    <textarea
                        aria-label="Counterparty JSON"
                        rows={14}
                        spellCheck={false}
                        className="w-full rounded-md border border-gray-300 bg-white p-2 font-mono text-xs"
                        value={json}
                        onChange={(e) => {
                            const t = e.target.value;
                            setJson(t);
                            if (!t.trim()) {
                                setJsonError("");
                                save(undefined);
                                return;
                            }
                            try {
                                const v = JSON.parse(t);
                                if (!v || typeof v !== "object" || Array.isArray(v))
                                    throw new Error("an object is expected");
                                setJsonError("");
                                save({
                                    actionGroups: arr(v.actionGroups),
                                    capabilities: v.capabilities ?? {},
                                });
                            } catch (err) {
                                setJsonError(`Not applied: ${(err as Error).message}`);
                            }
                        }}
                    />
                    {jsonError && <p className="text-red-600">{jsonError}</p>}
                </div>
            )}
            {known && view === "form" && (
                <div className="p-4 text-sm">
                    <Part title="Start from" field="counterparty">
                        <div className="flex flex-wrap gap-1.5">
                            {(editable ? PRESETS : PRESETS.slice(0, 1)).map((n) => (
                                <button
                                    key={n}
                                    type="button"
                                    disabled={!editable || (n === "Partly different" && !!blocked)}
                                    title={n === "Partly different" ? blocked : undefined}
                                    onClick={() => save(counterpartyPreset(S.you, etb, n))}
                                    className={`rounded-md border px-3 py-1 text-[13px] disabled:cursor-not-allowed disabled:opacity-50 ${
                                        preset === n
                                            ? "border-sky-700 bg-sky-700 font-semibold text-white"
                                            : "border-gray-300 bg-white text-gray-800"
                                    }`}
                                >
                                    {n}
                                </button>
                            ))}
                            {preset === "Custom" && (
                                <span className="rounded-md border border-sky-700 bg-sky-700 px-3 py-1 text-[13px] font-semibold text-white">
                                    Custom
                                </span>
                            )}
                        </div>
                        {editable && blocked && (
                            <p className="mt-1 text-xs text-amber-700">
                                Partly different is off:{" "}
                                {blocked.charAt(0).toLowerCase() + blocked.slice(1)}
                            </p>
                        )}
                        <p className="mt-1 text-xs text-gray-500">
                            {issuer
                                ? "Edit any option below to make a custom profile. A scheme is booked only with options both sides have; each option the mock investor sends that a scheme lacks becomes a refusal your issuer must make."
                                : "Edit any option below to make a custom profile. Only options both sides declare get a booking; your other options must not be sent."}
                        </p>
                    </Part>
                    <Part title="Action groups" field="actionGroups">
                        <EditChips
                            items={GRP}
                            on={S.them.groups}
                            onToggle={issuer ? undefined : toggle("actionGroups")}
                        />
                    </Part>
                    {!issuer && (
                        <Part title="Existing-customer check" field="etbCheckSupported">
                            <EditChips
                                items={[["true", "Supported"]]}
                                on={current.capabilities.etbCheckSupported === true ? ["true"] : []}
                                onToggle={
                                    editable
                                        ? () =>
                                              save({
                                                  ...current,
                                                  capabilities: {
                                                      ...current.capabilities,
                                                      etbCheckSupported:
                                                          current.capabilities.etbCheckSupported !==
                                                          true,
                                                  },
                                              })
                                        : undefined
                                }
                            />
                        </Part>
                    )}
                    <Part title="KYC methods" field="kycMethodsAccepted">
                        <EditChips
                            items={KY}
                            on={S.them.kyc}
                            onToggle={toggle("kycMethodsAccepted")}
                        />
                    </Part>
                    <Part title="Payment modes" field="paymentModesAccepted">
                        <EditChips
                            items={PY}
                            on={S.them.pay}
                            onToggle={toggle("paymentModesAccepted")}
                        />
                    </Part>
                    <Part title="Servicing actions" field="servicingActionsSupported">
                        <EditChips
                            items={SV}
                            on={S.them.svc}
                            onToggle={toggle("servicingActionsSupported")}
                        />
                    </Part>
                    {id && (
                        <div className="mt-2 border-t border-gray-200 pt-3">
                            <div className="mb-2 flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-gray-800">Scheme</span>
                                {schemes.map(({ id: x }, i) => (
                                    <button
                                        key={x}
                                        type="button"
                                        onClick={() => setAt(i)}
                                        className={`rounded-md border px-3 py-1 text-[13px] ${x === id ? "border-sky-600 bg-sky-50 font-semibold" : "border-gray-300"}`}
                                    >
                                        {x}
                                    </button>
                                ))}
                                <span className="text-xs text-gray-500">
                                    what the mock issuer accepts on this scheme
                                </span>
                            </div>
                            {none ? (
                                <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                                    No {sc?.c.kyc.length ? "payment mode" : "KYC method"} in common:
                                    the mock issuer offers no scheme, so there is no booking flow.
                                </p>
                            ) : (
                                <dl className="mb-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-[13px]">
                                    {(
                                        [
                                            ["KYC methods", sc!.c.kyc],
                                            ["Payment modes", sc!.c.pay],
                                            ["Servicing", sc!.c.svc],
                                        ] as [string, string[]][]
                                    ).map(([k, v]) => (
                                        <div key={k} className="contents">
                                            <dt className="text-gray-500">{k}</dt>
                                            <dd className="text-gray-800">
                                                {v.map(word).join(", ") || "None"}
                                            </dd>
                                        </div>
                                    ))}
                                    {(MOCK_RULES[id] ?? []).map(([k, v]) => (
                                        <div key={k} className="contents">
                                            <dt className="text-gray-500">{k}</dt>
                                            <dd className="text-gray-800">{v}</dd>
                                        </div>
                                    ))}
                                </dl>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
