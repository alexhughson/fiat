// Legalizations: target-scoped transforms that run on the lower IR after
// lowering, before toWire. This is where endpoint/model quirks live.

import { LintError, lintOrWarn } from "../../core/lint.js";
import {
    opData,
    type Op,
    type OpOf,
    type Program,
    type ThinkingEffort,
} from "../../core/ops.js";
import { firstOp } from "../../core/program.js";
import type { Target } from "../../core/rewrite.js";
import { asThinkingEffort } from "../../core/wire.js";
import type { AnthropicEffort, WireAnthropicMessage } from "./ops.js";

// The Messages API rejects requests without max_tokens, but most other
// providers treat it as optional — so a program translated from elsewhere
// often arrives without one. Filling in a ceiling conforms the request
// without changing its meaning (it's a cap, not an instruction).
export const DEFAULT_MAX_TOKENS = 4096;

export const defaultMaxTokens = (
    program: Program,
    _target: Target,
): Program => {
    if (firstOp(program, "llm.max_output_tokens")) return program;
    return [
        ...program,
        { op: "llm.max_output_tokens", value: DEFAULT_MAX_TOKENS },
    ];
};

export const legalizeUnsupportedSamplingParams = (
    program: Program,
    target: Target,
): Program => {
    if (!rejectsExplicitSampling(target.model) && !hasThinking(program))
        return program;

    return program.flatMap((op) => {
        if (op.op === "llm.temperature") {
            lintOrWarn(
                target.strict,
                `${target.model}: explicit temperature is rejected by the Anthropic Messages API`,
            );
            return [];
        }
        if (op.op !== "anthropic_messages.sampling") return [op];
        const { key } = opData<{ key: "top_p" | "top_k" }>(op);
        if (key === "top_p" || key === "top_k") {
            lintOrWarn(
                target.strict,
                `${target.model}: explicit ${key} is rejected by the Anthropic Messages API`,
            );
            return [];
        }
        return [op];
    });
};

export const validateOutputConfigEffort = (
    program: Program,
    target: Target,
): Program => {
    return program.flatMap((op) => {
        if (op.op !== "anthropic_messages.output_config") return [op];
        const config = opData<{ value: unknown }>(op).value;
        if (!isRecord(config)) {
            lintOrWarn(
                target.strict,
                "anthropic_messages output_config legalization requires output_config to be an object",
            );
            return [];
        }
        if (config.effort == null) return [op];
        if (!target.model) {
            lintOrWarn(
                target.strict,
                "anthropic_messages output_config.effort legalization requires llm.model",
            );
            return [op];
        }
        const effort = legalizeEffortForModel(
            target.model,
            config.effort,
            target.strict === true,
        );
        const { effort: _effort, ...rest } = config;
        if (!effort) {
            return Object.keys(rest).length === 0
                ? []
                : [{ ...op, value: rest }];
        }
        return [{ ...op, value: { ...rest, effort } }];
    });
};

export const legalizeThinking = (program: Program, target: Target): Program => {
    const thinkingOps = program.filter(
        (op) => op.op === "anthropic_messages.thinking",
    );
    if (thinkingOps.length === 0) return program;
    if (thinkingOps.length > 1) {
        lintOrWarn(
            target.strict,
            "anthropic_messages request: expected at most one thinking op",
        );
    }
    if (!target.model) {
        lintOrWarn(
            target.strict,
            "anthropic_messages thinking legalization requires llm.model",
        );
        return program.filter((op) => op.op !== "anthropic_messages.thinking");
    }
    if (hasRawThinkingParam(program)) {
        lintOrWarn(
            target.strict,
            "anthropic_messages thinking legalization conflicts with raw thinking_config",
        );
        return program.filter((op) => op.op !== "anthropic_messages.thinking");
    }

    const thinking = opData<{
        adaptiveEffort?: ThinkingEffort;
        manualBudgetTokens?: number;
        display?: "summarized" | "omitted";
    }>(thinkingOps[0]!);
    const replacement = thinkingParamsForModel(
        program,
        target.model,
        thinking,
        target.strict === true,
    );
    const replacesOutputConfig = replacement.some(
        (op) => op.op === "anthropic_messages.output_config",
    );

    return program.flatMap((op) => {
        if (op.op === "anthropic_messages.thinking") {
            return op === thinkingOps[0] ? replacement : [];
        }
        if (
            replacesOutputConfig &&
            op.op === "anthropic_messages.output_config"
        ) {
            return [];
        }
        return [op];
    });
};

export const validateModalities = (
    program: Program,
    target: Target,
): Program => {
    const modalities = anthropicModalities(program);
    if (modalities.size === 0) return program;
    if (!target.model) {
        throw new LintError(
            "anthropic_messages modality validation requires llm.model",
        );
    }
    for (const modality of modalities) {
        if (!supportsAnthropicModality(target.model, modality)) {
            throw new LintError(
                `${target.model}: Anthropic Messages does not support ${modality} input`,
            );
        }
    }
    return program;
};

function rejectsExplicitSampling(model?: string): boolean {
    return /^claude-(?:fable-5|mythos(?:-5|-preview)?|opus-4-[78]|sonnet-5)(?:-|$)/.test(
        model ?? "",
    );
}

function hasThinking(program: Program): boolean {
    return program.some((op) => {
        if (op.op === "anthropic_messages.thinking") {
            const thinking = opData<{
                adaptiveEffort?: ThinkingEffort;
                manualBudgetTokens?: number;
            }>(op);
            if (thinking.adaptiveEffort === "none") return false;
            if (
                thinking.adaptiveEffort === "minimal" &&
                thinking.manualBudgetTokens == null
            ) {
                return false;
            }
            return true;
        }
        if (op.op === "anthropic_messages.thinking_config") {
            const value = opData<{ value: unknown }>(op).value;
            return !(isRecord(value) && value.type === "disabled");
        }
        return false;
    });
}

function hasRawThinkingParam(program: Program): boolean {
    return program.some((op) => op.op === "anthropic_messages.thinking_config");
}

function thinkingParamsForModel(
    program: Program,
    model: string,
    thinking: {
        adaptiveEffort?: ThinkingEffort;
        manualBudgetTokens?: number;
        display?: "summarized" | "omitted";
    },
    strict: boolean,
): Op[] {
    if (thinking.adaptiveEffort === "none") {
        if (thinkingAlwaysOn(model)) {
            lintOrWarn(
                strict,
                `${model}: thinking cannot be disabled on the Anthropic Messages API`,
            );
            return [];
        }
        if (thinkingOnByDefault(model)) {
            return [
                {
                    op: "anthropic_messages.thinking_config",
                    value: { type: "disabled" },
                },
            ];
        }
        return [];
    }

    if (
        thinking.adaptiveEffort === "minimal" &&
        thinking.manualBudgetTokens == null
    ) {
        lintOrWarn(
            strict,
            `${model}: Anthropic Messages does not support llm.thinking effort "minimal"`,
        );
        return [];
    }

    if (usesAdaptiveThinking(model)) {
        const effort = legalizeEffortForModel(
            model,
            thinking.adaptiveEffort,
            strict,
        );
        return [
            {
                op: "anthropic_messages.thinking_config",
                value: {
                    type: "adaptive",
                    ...(thinking.display ? { display: thinking.display } : {}),
                },
            },
            ...(effort ? outputConfigWithEffort(program, effort, strict) : []),
        ];
    }

    const budget =
        thinking.manualBudgetTokens ??
        thinkingBudgetForEffort(
            (thinking.adaptiveEffort ?? "medium") as AnthropicEffort,
        );
    if (!isPositiveInteger(budget)) {
        lintOrWarn(
            strict,
            `${model}: manual thinking requires a positive manualBudgetTokens value`,
        );
        return [];
    }
    const maxTokens = firstOp(program, "llm.max_output_tokens") as
        OpOf<"llm.max_output_tokens"> | undefined;
    const clamped = Boolean(maxTokens && budget >= maxTokens.value);
    const legalBudget = clamped ? maxTokens!.value - 1 : budget;
    if (!isPositiveInteger(legalBudget)) {
        lintOrWarn(
            strict,
            `${model}: manual thinking budget_tokens must be less than max_tokens`,
        );
        return [];
    }
    if (clamped) {
        lintOrWarn(
            strict,
            `${model}: manual thinking budget_tokens must be less than max_tokens`,
        );
    }
    return [
        {
            op: "anthropic_messages.thinking_config",
            value: {
                type: "enabled",
                budget_tokens: legalBudget,
                ...(thinking.display ? { display: thinking.display } : {}),
            },
        },
    ];
}

function thinkingAlwaysOn(model: string): boolean {
    return /^claude-(?:fable-5|mythos(?:-5|-preview)?|opus-5-5|sonnet-5-5)(?:-|$)/.test(
        model,
    );
}

function thinkingOnByDefault(model: string): boolean {
    return (
        !thinkingAlwaysOn(model) &&
        /^claude-(?:sonnet-5|opus-5|haiku-5-5)(?:-|$)/.test(model)
    );
}

function usesAdaptiveThinking(model: string): boolean {
    return /^claude-(?:sonnet-5|sonnet-4-6|opus-4-[678]|fable-5|mythos(?:-5|-preview)?)(?:-|$)/.test(
        model,
    );
}

function legalizeEffortForModel(
    model: string,
    effort: unknown,
    strict: boolean,
): AnthropicEffort | undefined {
    if (effort == null) return undefined;
    let parsed: ThinkingEffort;
    try {
        parsed = asThinkingEffort(effort, "output_config.effort");
    } catch (error) {
        if (strict) throw error;
        console.warn(`metamodel: ${(error as Error).message}`);
        return undefined;
    }
    if (!supportsEffort(model)) {
        lintOrWarn(
            strict,
            `${model}: output_config.effort is not supported by the Anthropic Messages API`,
        );
        return undefined;
    }
    if (parsed === "none") {
        lintOrWarn(
            strict,
            `${model}: output_config.effort "none" is not supported by the Anthropic Messages API`,
        );
        return undefined;
    }
    if (parsed === "minimal") {
        lintOrWarn(
            strict,
            `${model}: output_config.effort "minimal" is not supported by the Anthropic Messages API`,
        );
        return undefined;
    }
    if (parsed === "max") {
        const clamped = supportsXHighEffort(model) ? "xhigh" : "high";
        lintOrWarn(
            strict,
            `${model}: output_config.effort "max" is not supported by the Anthropic Messages API, clamped to "${clamped}"`,
        );
        return clamped;
    }
    if (parsed === "xhigh" && !supportsXHighEffort(model)) {
        lintOrWarn(
            strict,
            `${model}: output_config.effort "xhigh" is not supported by the Anthropic Messages API, clamped to "high"`,
        );
        return "high";
    }
    return parsed;
}

function supportsEffort(model: string): boolean {
    return /^claude-(?:fable-5|mythos(?:-5|-preview)?|opus-4-[5678]|sonnet-5|sonnet-4-6)(?:-|$)/.test(
        model,
    );
}

function supportsXHighEffort(model: string): boolean {
    return /^claude-(?:fable-5|mythos-5|opus-4-[78]|sonnet-5)(?:-|$)/.test(
        model,
    );
}

function outputConfigWithEffort(
    program: Program,
    effort: AnthropicEffort,
    strict: boolean,
): Op[] {
    const existing = program.find(
        (op) => op.op === "anthropic_messages.output_config",
    );
    if (!existing) {
        return [
            {
                op: "anthropic_messages.output_config",
                value: { effort },
            },
        ];
    }

    const value = opData<{ value: unknown }>(existing).value;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        lintOrWarn(
            strict,
            "anthropic_messages thinking legalization requires output_config to be an object",
        );
        return [
            {
                op: "anthropic_messages.output_config",
                value: { effort },
            },
        ];
    }
    const config = value as Record<string, unknown>;
    if ("effort" in config && config.effort !== effort) {
        lintOrWarn(
            strict,
            "anthropic_messages thinking legalization conflicts with existing output_config.effort",
        );
    }

    return [
        {
            op: "anthropic_messages.output_config",
            value: { ...config, effort },
        },
    ];
}

function thinkingBudgetForEffort(effort: AnthropicEffort): number {
    switch (effort) {
        case "low":
            return 1024;
        case "medium":
            return 4096;
        case "high":
            return 8192;
        case "xhigh":
            return 16384;
        case "max":
            return 24576;
    }
}

function isPositiveInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function anthropicModalities(program: Program): Set<string> {
    const modalities = new Set<string>();
    for (const op of program) {
        if (op.op === "llm.audio") modalities.add("audio");
        if (op.op === "llm.video") modalities.add("video");
        if (op.op !== "anthropic_messages.message") continue;
        const message = opData<{ message: WireAnthropicMessage }>(op).message;
        if (!Array.isArray(message.content)) continue;
        for (const block of message.content) {
            if (block.type === "image") modalities.add("image");
            if (block.type === "document") modalities.add("document");
        }
    }
    return modalities;
}

function supportsAnthropicModality(model: string, modality: string): boolean {
    switch (modality) {
        case "image":
        case "document":
            return /^claude-(?:haiku|sonnet|opus|fable|mythos|3)(?:-|$)/.test(
                model,
            );
        default:
            return false;
    }
}

export const legalizations: ((program: Program, target: Target) => Program)[] =
    [
        defaultMaxTokens,
        legalizeUnsupportedSamplingParams,
        legalizeThinking,
        validateOutputConfigEffort,
        validateModalities,
    ];
