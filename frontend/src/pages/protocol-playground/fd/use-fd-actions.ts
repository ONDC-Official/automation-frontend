import { useMemo } from "react";
import { useGetSpecQuery } from "@store/api";
import { isFdDomain } from "@pages/protocol-playground/fd/fd-playground";

/**
 * FD's actions from its build (meta.supportedActions: every action and the actions that may follow it),
 * for the playground's Add / Edit Action pickers. Returns undefined for other domains, which keep the
 * Beckn action list.
 */
export const useFdActions = (domain?: string, version?: string): string[] | undefined => {
    const skip = !isFdDomain(domain) || !version;
    const { data } = useGetSpecQuery(
        { domain: domain ?? "", version: version ?? "", include: ["meta"] },
        { skip }
    );
    return useMemo(() => {
        if (skip) return undefined;
        const supported = data?.["x-supported-actions"]?.supportedActions ?? {};
        const actions = new Set<string>();
        for (const [action, next] of Object.entries(supported)) {
            if (action !== "null") actions.add(action);
            for (const n of next) actions.add(n);
        }
        return [...actions].sort();
    }, [skip, data]);
};
