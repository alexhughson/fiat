import { describe, expect, test } from "bun:test";
import {
    AnthropicTranslator,
    OpenAIChatTranslator,
    OpenAIResponsesTranslator,
} from "../src/index";

describe("llm.thinking effort none and minimal", () => {
    test("a Chat Completions body with reasoning_effort minimal raises and lowers back unchanged", () => {
        const body = {
            model: "gpt-5",
            reasoning_effort: "minimal",
            messages: [{ role: "user", content: "hi" }],
        };

        const program = OpenAIChatTranslator.fromBody(body);

        expect(program).toContainEqual({
            op: "llm.thinking",
            effort: "minimal",
        });
        expect(OpenAIChatTranslator.toBody(program)).toEqual(body);
    });

    test("a Chat Completions body with reasoning_effort none raises and lowers back unchanged", () => {
        const body = {
            model: "gpt-5.1",
            reasoning_effort: "none",
            messages: [{ role: "user", content: "hi" }],
        };

        expect(
            OpenAIChatTranslator.toBody(OpenAIChatTranslator.fromBody(body)),
        ).toEqual(body);
    });

    test("a Responses body with reasoning effort none sent to Anthropic does not turn thinking on", () => {
        const program = OpenAIResponsesTranslator.fromBody({
            model: "claude-opus-4-6",
            max_output_tokens: 1000,
            reasoning: { effort: "none" },
            input: "hi",
        });

        expect(AnthropicTranslator.toBody(program)).toEqual({
            model: "claude-opus-4-6",
            max_tokens: 1000,
            messages: [
                {
                    role: "user",
                    content: [{ type: "text", text: "hi" }],
                },
            ],
        });
    });

    test("a Responses body with an effort OpenAI does not list throws and names the value", () => {
        expect(() =>
            OpenAIResponsesTranslator.fromBody({
                model: "gpt-5.1",
                reasoning: { effort: "extreme" },
                input: "hi",
            }),
        ).toThrow('"extreme"');
    });
});
