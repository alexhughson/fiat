import type { Op, OpOf } from "../core/ops.js";
import type { Stage } from "../core/rewrite.js";
import { deepseekRules } from "./deepseek.js";

export interface Host {
    name: string;
    api?: string;
    apiVersion?: string;
    region?: string;
}

export interface Fixers {
    image?: (op: OpOf<"llm.image">) => Op[];
}

const hostBuckets = new Map<
    string,
    (query: { host: Host; fixers?: Fixers }) => Stage[]
>([["deepseek", deepseekRules]]);

export function lookupRules(query: { host: Host; fixers?: Fixers }): Stage[] {
    const bucket = hostBuckets.get(query.host.name);
    return bucket ? bucket(query) : [];
}
