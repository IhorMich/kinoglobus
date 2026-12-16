import postgres from "npm:postgres@3.4.7";
import {createDispatchHandler} from "../_shared/editorial-dispatch-handler.mjs";
import {createTmdbClient} from "../_shared/editorial-tmdb-client.mjs";
import {runDailyDispatch} from "../_shared/editorial-daily.mjs";

function required(name: string): string {
    const value = Deno.env.get(name);
    if (!value) throw new Error("Missing " + name);
    return value;
}
const connection = postgres(required("MOVEN_EDITORIAL_DATABASE_URL"), {max: 2, prepare: false});
const query = async (statement: string, parameters: string[]) =>
    ({rows: await connection.unsafe(statement, parameters)});
const tmdb = required("MOVEN_TMDB_TOKEN");

Deno.serve(createDispatchHandler({
    token: required("MOVEN_EDITORIAL_REFRESH_TOKEN"),
    start: async (dispatchId: string) => {
        try {
            const result = await runDailyDispatch({dispatchId, query,
                client: createTmdbClient({token: tmdb, maxRequests: 28})});
            console.info("editorial-daily", dispatchId, result);
        } catch {
            console.error("editorial-daily", dispatchId, "DAILY_FAILED");
        }
    },
    waitUntil: (task: Promise<void>) => EdgeRuntime.waitUntil(task)
}));
