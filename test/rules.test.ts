import { describe, expect, test } from "bun:test";
import {
    LintError,
    OpenAIChatTranslator,
    lookupRules,
    stagePipeline,
    type Program,
    type Stage,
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

describe("rule lookup", () => {
    test("a host that takes no images gets a rule that throws on an image when the caller passes no image fixer", () => {
        const rules = lookupRules({ host: { name: "deepseek" } });

        expect(() => stagePipeline(rules)(imageRequest)).toThrow(LintError);
        expect(() => stagePipeline(rules)(imageRequest)).toThrow(
            "fixers.image",
        );
    });

    test("the caller's image fixer decides what replaces each image", () => {
        const rules = lookupRules({
            host: { name: "deepseek" },
            fixers: {
                image: () => [
                    {
                        op: "llm.text",
                        role: "user",
                        content: "[image: a red square]",
                    },
                ],
            },
        });

        expect(
            OpenAIChatTranslator.toBody(stagePipeline(rules)(imageRequest)),
        ).toEqual({
            model: "deepseek-chat",
            messages: [
                { role: "user", content: "[image: a red square]" },
                { role: "user", content: "What is in this picture?" },
            ],
        });
    });

    test("a fixer is never called for a host that takes images", () => {
        let calls = 0;
        const rules = lookupRules({
            host: { name: "openai" },
            fixers: {
                image: () => {
                    calls += 1;
                    return [];
                },
            },
        });
        const program: Program = [
            { op: "llm.model", model: "gpt-4o" },
            ...imageRequest.slice(1),
        ];

        expect(stagePipeline(rules)(program)).toEqual(program);
        expect(calls).toBe(0);
    });

    test("a caller adds its own rule to the list the lookup returns", () => {
        const dropTemperature: Stage = (program) =>
            program.filter((op) => op.op !== "llm.temperature");
        const rules = [
            ...lookupRules({ host: { name: "openai" } }),
            dropTemperature,
        ];

        expect(
            OpenAIChatTranslator.toBody(
                stagePipeline(rules)([
                    { op: "llm.model", model: "gpt-4o" },
                    { op: "llm.temperature", value: 0.2 },
                    { op: "llm.text", role: "user", content: "hi" },
                ]),
            ),
        ).toEqual({
            model: "gpt-4o",
            messages: [{ role: "user", content: "hi" }],
        });
    });

    test("toBody still applies the dialect's own legalizations, which read only the program", () => {
        expect(
            OpenAIChatTranslator.toBody([
                { op: "llm.model", model: "gpt-5.2" },
                { op: "llm.text", role: "system", content: "be brief" },
                { op: "llm.text", role: "user", content: "hi" },
            ]),
        ).toEqual({
            model: "gpt-5.2",
            messages: [
                { role: "developer", content: "be brief" },
                { role: "user", content: "hi" },
            ],
        });
    });

    test("a translator holds no rule list", () => {
        expect("withRules" in OpenAIChatTranslator).toBe(false);
        expect("rules" in OpenAIChatTranslator).toBe(false);
    });

    test("deepseek passes a text-only program through without an image fixer", () => {
        const rules = lookupRules({ host: { name: "deepseek" } });
        const textOnly: Program = [
            { op: "llm.model", model: "deepseek-chat" },
            { op: "llm.text", role: "user", content: "hello" },
        ];

        expect(stagePipeline(rules)(textOnly)).toEqual(textOnly);
        expect(() => stagePipeline(rules)(imageRequest)).toThrow("llm.image");
    });
});
