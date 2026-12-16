import postgres from "npm:postgres@3.4.7";
import {createDispatchHandler} from "../_shared/editorial-dispatch-handler.mjs";
import {createEditorialPostgresAdapter} from "../_shared/editorial-postgres-adapter.mjs";
import {createTmdbClient} from "../_shared/editorial-tmdb-client.mjs";
import {runEditorialRefresh} from "../_shared/editorial-refresh-worker.mjs";

function required(name: string): string {
    const value = Deno.env.get(name);
    if (!value) throw new Error("Missing " + name);
    return value;
}

const connection = postgres(required("MOVEN_EDITORIAL_DATABASE_URL"), {max: 2, prepare: false});
const db = createEditorialPostgresAdapter({
    query: async (statement: string, parameters: postgres.ParameterOrJSON<never>[]) =>
        ({rows: await connection.unsafe(statement, parameters)})
});
const tmdbToken = required("MOVEN_TMDB_TOKEN");

Deno.serve(createDispatchHandler({
    token: required("MOVEN_EDITORIAL_REFRESH_TOKEN"),
    start: async (dispatchId: string) => {
        const result = await runEditorialRefresh({db, client: createTmdbClient({token: tmdbToken}),
            catalogChangesOnly: true,
            validateCandidates: true,
            slice: {maxRequests: 60, maxDurationMs: 45000}});
        console.info("editorial-refresh", dispatchId, result.status);
    },
    waitUntil: (task: Promise<void>) => EdgeRuntime.waitUntil(task)
}));
