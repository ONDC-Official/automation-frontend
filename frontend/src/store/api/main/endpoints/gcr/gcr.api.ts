import { API_ROUTES } from "@services/apiRoutes";
import { mainApi } from "@store/api/main/mainApi";
import type { IGcrReport } from "./types";

export const gcrApi = mainApi.injectEndpoints({
    endpoints: (builder) => ({
        // Public: needs no login.
        getGcrReport: builder.query<IGcrReport, { reportId: string }>({
            query: ({ reportId }) => ({
                url: API_ROUTES.GCR.REPORT_BY_ID(reportId),
                method: "GET",
            }),
        }),
    }),
});

export const { useGetGcrReportQuery } = gcrApi;
