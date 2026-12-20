import { LintError } from "../core/lint.js";
import type { OpOf, Program } from "../core/ops.js";
import type { Stage } from "../core/rewrite.js";
import type { Fixers, Host } from "./index.js";

function handleUnsupportedImages(query: {
    host: Host;
    fixers?: Fixers;
}): Stage {
    return (program: Program): Program =>
        program.flatMap((op) => {
            if (op.op !== "llm.image") return [op];
            const imageOp = op as OpOf<"llm.image">;
            if (!query.fixers?.image) {
                throw new LintError(
                    `host "${query.host.name}" does not support llm.image; pass fixers.image to replace it`,
                );
            }
            return query.fixers.image(imageOp);
        });
}

export function deepseekRules(query: { host: Host; fixers?: Fixers }): Stage[] {
    return [handleUnsupportedImages(query)];
}
