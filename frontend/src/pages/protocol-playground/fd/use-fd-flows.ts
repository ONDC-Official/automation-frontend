import { useMemo } from "react";
import { useGetSpecQuery } from "@store/api";
import type { ComboBoxOptionInput } from "@components/Shadcn/ComboBox/combo-box-options";
import { isFdDomain } from "@pages/protocol-playground/fd/fd-playground";

/** FD's flows from its build (the Developer Guide's spec API), for the starter's flow picker. Nothing is fetched for other domains. */
export const useFdFlows = (domain: string, version: string) => {
    const skip = !isFdDomain(domain) || !version;
    const { data, isFetching } = useGetSpecQuery({ domain, version, include: ["flows"] }, { skip });
    return useMemo(() => {
        const flows = skip ? [] : (data?.["x-flows"] ?? []);
        const options: ComboBoxOptionInput[] = flows.map((f) => ({
            value: f.flowId,
            label: f.flowId,
        }));
        return { flows, options, isFetching };
    }, [skip, data, isFetching]);
};
