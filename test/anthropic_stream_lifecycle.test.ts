import { describe, expect, test } from "bun:test";
import { AnthropicTranslator, opsOf, type Program } from "../src/index";

// The events of one streamed Messages API response from Anthropic
// (`POST /v1/messages` with `"stream": true`) that answers "Hello".
const events = [
    {
        type: "message_start",
        message: {
            id: "msg_01",
            type: "message",
            role: "assistant",
            model: "claude-opus-5",
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: {
                input_tokens: 12,
                cache_creation_input_tokens: 0,
                cache_read_input_tokens: 0,
                output_tokens: 1,
            },
        },
    },
    {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
    },
    { type: "ping" },
    {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "Hel" },
    },
    {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "lo" },
    },
    { type: "content_block_stop", index: 0 },
    {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: {
            input_tokens: null,
            cache_creation_input_tokens: null,
            cache_read_input_tokens: null,
            output_tokens: 5,
        },
    },
    { type: "message_stop" },
];

describe("an Anthropic text stream from its first event to its last", () => {
    test("every event raises", () => {
        for (const event of events) {
            expect(() =>
                AnthropicTranslator.fromStreamResponse(event),
            ).not.toThrow();
        }
    });

    test("message_start raises the response id, the model that answered, and the input token count", () => {
        const program = AnthropicTranslator.fromStreamResponse(events[0]);

        expect(program).toContainEqual({ op: "response.id", id: "msg_01" });
        expect(program).toContainEqual({
            op: "llm.model",
            model: "claude-opus-5",
        });
        expect(program.find((op) => op.op === "response.usage")).toMatchObject({
            inputTokens: 12,
        });
    });

    test("the raised stream holds the answer text", () => {
        const program: Program = events.flatMap((event) =>
            AnthropicTranslator.fromStreamResponse(event),
        );

        expect(
            opsOf(program, "response.text_delta")
                .map((op) => op.content)
                .join(""),
        ).toBe("Hello");
    });

    test("each event lowers back to the same Anthropic event", () => {
        for (const event of events) {
            expect(
                AnthropicTranslator.toStreamResponse(
                    AnthropicTranslator.fromStreamResponse(event),
                ),
            ).toEqual(event);
        }
    });
});
