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

// A user's media translator: deepseek-chat accepts no image input, so each
// llm.image becomes an llm.text that describes it.
const describeImagesForDeepSeek: Rule = {
    name: "user.describe_images",
    phase: "core",
    kinds: ["request"],
    run: (program, target) => {
        if (target.model !== "deepseek-chat") return program;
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
    test("a core rule a user adds runs before lowering and can replace media the target model does not accept", () => {
        expect(() => OpenAIChatTranslator.toBody(imageRequest)).toThrow(
            "does not support image input",
        );

        const translator = OpenAIChatTranslator.withRules((rules) => [
            describeImagesForDeepSeek,
            ...rules,
        ]);

        expect(translator.toBody(imageRequest)).toEqual({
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
});
