import { describe, expect, test } from "bun:test";
import {
    AnthropicTranslator,
    OpenAIChatTranslator,
    type Op,
    type Program,
    type Rule,
    type Target,
} from "../src/index";

const imageRequest: Program = [
    { op: "llm.model", model: "deepseek-chat" },
    {
        op: "llm.image",
        role: "user",
        source: { type: "base64", mediaType: "image/png", data: "AAAA" },
    },
    { op: "llm.text", role: "user", content: "What is in this picture?" },
];

// A user's media translator: the host "deepseek" accepts no image input, so
// each llm.image becomes an llm.text that describes it.
const describeImagesForDeepSeek: Rule = {
    name: "user.describe_images",
    phase: "core",
    kinds: ["request"],
    run: (program, target) => {
        if (target.host?.name !== "deepseek") return program;
        return program.map((op): Op =>
            op.op === "llm.image"
                ? {
                      op: "llm.text",
                      role: "user",
                      content: "[image: a red square]",
                  }
                : op,
        );
    },
};

describe("legalize rules", () => {
    test("a core rule a user adds runs before lowering and can replace media the host does not accept", () => {
        expect(() => OpenAIChatTranslator.toBody(imageRequest)).toThrow(
            "does not support image input",
        );

        const translator = OpenAIChatTranslator.withRules((rules) => [
            describeImagesForDeepSeek,
            ...rules,
        ]);

        expect(() => translator.toBody(imageRequest)).toThrow(
            "does not support image input",
        );
        expect(
            translator.toBody(imageRequest, { host: { name: "deepseek" } }),
        ).toEqual({
            model: "deepseek-chat",
            messages: [
                { role: "user", content: "[image: a red square]" },
                { role: "user", content: "What is in this picture?" },
            ],
        });
    });

    test("a core rule receives the target dialect, kind and model", () => {
        const seen: Target[] = [];
        const record: Rule = {
            name: "user.record_target",
            phase: "core",
            kinds: ["request", "response"],
            run: (program, target) => {
                seen.push(target);
                return program;
            },
        };
        const translator = AnthropicTranslator.withRules((rules) => [
            record,
            ...rules,
        ]);

        translator.toBody([
            { op: "llm.model", model: "claude-opus-4-6" },
            { op: "llm.max_output_tokens", value: 100 },
            { op: "llm.text", role: "user", content: "hi" },
        ]);
        translator.toResponse([
            { op: "llm.model", model: "claude-opus-4-6" },
            { op: "llm.text", role: "assistant", content: "hello" },
            { op: "response.stop", reason: "end_turn" },
        ]);

        expect(seen).toEqual([
            {
                dialect: "anthropic_messages",
                kind: "request",
                model: "claude-opus-4-6",
            },
            {
                dialect: "anthropic_messages",
                kind: "response",
                model: "claude-opus-4-6",
            },
        ]);
    });

    test("a rule runs only for the kinds it lists", () => {
        let runs = 0;
        const requestOnly: Rule = {
            name: "user.count",
            phase: "core",
            kinds: ["request"],
            run: (program) => {
                runs += 1;
                return program;
            },
        };
        const translator = AnthropicTranslator.withRules((rules) => [
            requestOnly,
            ...rules,
        ]);

        translator.toResponse([
            { op: "llm.model", model: "claude-opus-4-6" },
            { op: "llm.text", role: "assistant", content: "hello" },
            { op: "response.stop", reason: "end_turn" },
        ]);

        expect(runs).toBe(0);
    });

    test("a lowered rule runs on the target dialect's ops before the body is written", () => {
        const nameEveryMessage: Rule = {
            name: "user.name_every_message",
            phase: "lowered",
            kinds: ["request"],
            run: (program) =>
                program.map((op) =>
                    op.op === "openai_chat.message"
                        ? {
                              ...op,
                              message: {
                                  ...(op.message as Record<string, unknown>),
                                  name: "alex",
                              },
                          }
                        : op,
                ),
        };
        const translator = OpenAIChatTranslator.withRules((rules) => [
            ...rules,
            nameEveryMessage,
        ]);

        expect(
            translator.toBody([
                { op: "llm.model", model: "gpt-4o" },
                { op: "llm.text", role: "user", content: "hi" },
            ]),
        ).toEqual({
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi", name: "alex" }],
        });
    });

    test("built-in rules are listed by name, and removing one by name turns it off", () => {
        const program: Program = [
            { op: "llm.model", model: "gpt-5.2" },
            { op: "llm.text", role: "system", content: "be brief" },
            { op: "llm.text", role: "user", content: "hi" },
        ];
        expect(OpenAIChatTranslator.toBody(program)).toEqual({
            model: "gpt-5.2",
            messages: [
                { role: "developer", content: "be brief" },
                { role: "user", content: "hi" },
            ],
        });
        expect(OpenAIChatTranslator.rules.map((rule) => rule.name)).toContain(
            "openai_chat.developer_messages",
        );

        const translator = OpenAIChatTranslator.withRules((rules) =>
            rules.filter(
                (rule) => rule.name !== "openai_chat.developer_messages",
            ),
        );

        expect(translator.toBody(program)).toEqual({
            model: "gpt-5.2",
            messages: [
                { role: "system", content: "be brief" },
                { role: "user", content: "hi" },
            ],
        });
        expect(OpenAIChatTranslator.toBody(program)).toMatchObject({
            messages: [{ role: "developer" }, { role: "user" }],
        });
    });

    test("a core rule runs after drops and beforeLower, and its model change reaches lowered rules", () => {
        const seenOps: string[][] = [];
        const seenTargets: Target[] = [];
        const rerouteModel: Rule = {
            name: "user.reroute_model",
            phase: "core",
            kinds: ["request"],
            run: (program, target) => {
                seenOps.push(program.map((op) => op.op));
                seenTargets.push(target);
                return program.map((op) =>
                    op.op === "llm.model"
                        ? { op: "llm.model", model: "gpt-5.2" }
                        : op,
                );
            },
        };
        const recordLoweredTarget: Rule = {
            name: "user.record_lowered_target",
            phase: "lowered",
            kinds: ["request"],
            run: (program, target) => {
                seenTargets.push(target);
                return program;
            },
        };
        const translator = OpenAIChatTranslator.withRules((rules) => [
            rerouteModel,
            ...rules,
            recordLoweredTarget,
        ]);

        const body = translator.toBody(
            [
                { op: "meta.trace", traceId: "trace-1" },
                { op: "response.stop", reason: "end_turn" },
                { op: "llm.model", model: "deepseek-chat" },
                { op: "llm.text", role: "system", content: "be brief" },
                { op: "llm.text", role: "user", content: "hi" },
            ],
            {
                beforeLower: (program) =>
                    program.map((op) =>
                        op.op === "llm.model"
                            ? { op: "llm.model", model: "gpt-4o" }
                            : op,
                    ),
                strict: true,
            },
        );

        expect(seenOps).toEqual([["llm.model", "llm.text", "llm.text"]]);
        expect(seenTargets).toEqual([
            {
                dialect: "openai_chat",
                kind: "request",
                model: "gpt-4o",
                strict: true,
            },
            {
                dialect: "openai_chat",
                kind: "request",
                model: "gpt-5.2",
                strict: true,
            },
        ]);
        expect(body).toEqual({
            model: "gpt-5.2",
            messages: [
                { role: "developer", content: "be brief" },
                { role: "user", content: "hi" },
            ],
        });
    });

    test("response_stream rules run on stream lowering only", () => {
        const seen: Target[] = [];
        const tagStreamDelta: Rule = {
            name: "user.tag_stream_delta",
            phase: "core",
            kinds: ["response_stream"],
            run: (program, target) => {
                seen.push(target);
                return program.map((op) =>
                    op.op === "response.text_delta"
                        ? { ...op, content: `[stream] ${op.content}` }
                        : op,
                );
            },
        };
        const translator = OpenAIChatTranslator.withRules((rules) => [
            ...rules,
            tagStreamDelta,
        ]);

        translator.toBody([
            { op: "llm.model", model: "gpt-4o" },
            { op: "llm.text", role: "user", content: "hi" },
        ]);
        expect(seen).toEqual([]);

        const chunk = translator.toStreamResponse([
            { op: "llm.model", model: "gpt-4o" },
            { op: "response.text_delta", content: "hello" },
        ]);

        expect(seen).toEqual([
            {
                dialect: "openai_chat",
                kind: "response_stream",
                model: "gpt-4o",
            },
        ]);
        expect(chunk).toMatchObject({
            model: "gpt-4o",
            choices: [{ delta: { content: "[stream] hello" } }],
        });
    });

    test("a rule sees the host that a call names, and no host when the call names none", () => {
        const seen: Target[] = [];
        const record: Rule = {
            name: "user.record_host",
            phase: "lowered",
            kinds: ["request"],
            run: (program, target) => {
                seen.push(target);
                return program;
            },
        };
        const translator = AnthropicTranslator.withRules((rules) => [
            ...rules,
            record,
        ]);
        const program: Program = [
            { op: "llm.model", model: "claude-opus-4-6" },
            { op: "llm.max_output_tokens", value: 100 },
            { op: "llm.text", role: "user", content: "hi" },
        ];

        translator.toBody(program, {
            host: { name: "bedrock", api: "converse", region: "us-east-1" },
        });
        translator.toBody(program);

        expect(seen.map((target) => target.host)).toEqual([
            { name: "bedrock", api: "converse", region: "us-east-1" },
            undefined,
        ]);
    });

    test("a rule can key on two params that conflict in one request, with no model check", () => {
        // DeepSeek rejects a forced tool choice while thinking is on.
        const dropForcedToolChoiceWhileThinking: Rule = {
            name: "user.deepseek_forced_tool_choice",
            phase: "core",
            kinds: ["request"],
            run: (program, target) => {
                if (target.host?.name !== "deepseek") return program;
                if (!program.some((op) => op.op === "llm.thinking"))
                    return program;
                return program.filter(
                    (op) =>
                        !(
                            op.op === "llm.tool_choice" &&
                            typeof op.value === "object"
                        ),
                );
            },
        };
        const translator = OpenAIChatTranslator.withRules((rules) => [
            dropForcedToolChoiceWhileThinking,
            ...rules,
        ]);
        const program: Program = [
            { op: "llm.model", model: "deepseek-v4" },
            { op: "llm.thinking", effort: "high" },
            {
                op: "llm.tool",
                name: "lookup",
                inputSchema: { type: "object", properties: {} },
            },
            { op: "llm.tool_choice", value: { name: "lookup" } },
            { op: "llm.text", role: "user", content: "hi" },
        ];

        expect(
            translator.toBody(program, { host: { name: "deepseek" } }),
        ).not.toHaveProperty("tool_choice");
        expect(translator.toBody(program)).toHaveProperty("tool_choice");
        expect(
            translator.toBody(
                program.filter((op) => op.op !== "llm.thinking"),
                { host: { name: "deepseek" } },
            ),
        ).toHaveProperty("tool_choice");
    });

    test("host passes through to rules on responses and response streams", () => {
        const seen: Target[] = [];
        const record: Rule = {
            name: "user.record_host_all_kinds",
            phase: "core",
            kinds: ["response", "response_stream"],
            run: (program, target) => {
                seen.push(target);
                return program;
            },
        };
        const translator = OpenAIChatTranslator.withRules((rules) => [
            record,
            ...rules,
        ]);

        translator.toResponse(
            [
                { op: "llm.model", model: "gpt-4o" },
                { op: "llm.text", role: "assistant", content: "hi" },
                { op: "response.stop", reason: "end_turn" },
            ],
            { host: { name: "azure", apiVersion: "2026-04-01" } },
        );
        translator.toStreamResponse(
            [
                { op: "llm.model", model: "gpt-4o" },
                { op: "response.text_delta", content: "hi" },
            ],
            { host: { name: "azure", apiVersion: "2026-04-01" } },
        );

        expect(seen).toEqual([
            {
                dialect: "openai_chat",
                kind: "response",
                model: "gpt-4o",
                host: { name: "azure", apiVersion: "2026-04-01" },
            },
            {
                dialect: "openai_chat",
                kind: "response_stream",
                model: "gpt-4o",
                host: { name: "azure", apiVersion: "2026-04-01" },
            },
        ]);
    });

    test("a rule can key on the API version a host serves, with no model check", () => {
        // Anthropic's 2026-10-21 API version rejects any temperature.
        const noSamplingOnVersion: Rule = {
            name: "user.anthropic_2026_10_21_sampling",
            phase: "core",
            kinds: ["request"],
            run: (program, target) =>
                target.host?.apiVersion === "2026-10-21"
                    ? program.filter((op) => op.op !== "llm.temperature")
                    : program,
        };
        const translator = AnthropicTranslator.withRules((rules) => [
            noSamplingOnVersion,
            ...rules,
        ]);
        const program: Program = [
            { op: "llm.model", model: "claude-haiku-4-5" },
            { op: "llm.max_output_tokens", value: 100 },
            { op: "llm.temperature", value: 0.2 },
            { op: "llm.text", role: "user", content: "hi" },
        ];

        expect(
            translator.toBody(program, {
                host: { name: "anthropic", apiVersion: "2026-10-21" },
            }),
        ).not.toHaveProperty("temperature");
        expect(
            translator.toBody(program, {
                host: { name: "anthropic", apiVersion: "2023-06-01" },
            }),
        ).toHaveProperty("temperature", 0.2);
    });

    test("a fact fixed for one deployment rides in the rule's closure, not in the target", () => {
        const makeNoImagesRule = (deployment: {
            imagesAllowed: boolean;
        }): Rule => ({
            name: "user.deployment_images",
            phase: "core",
            kinds: ["request"],
            run: (program) =>
                deployment.imagesAllowed
                    ? program
                    : program.filter((op) => op.op !== "llm.image"),
        });
        const program: Program = [
            { op: "llm.model", model: "gpt-4o" },
            {
                op: "llm.image",
                role: "user",
                source: { type: "url", url: "https://example.com/a.png" },
            },
            { op: "llm.text", role: "user", content: "hi" },
        ];

        expect(
            OpenAIChatTranslator.withRules((rules) => [
                makeNoImagesRule({ imagesAllowed: false }),
                ...rules,
            ]).toBody(program),
        ).toEqual({
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi" }],
        });
    });
});
