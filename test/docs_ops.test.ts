import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
    AnthropicTranslator,
    GeminiTranslator,
    OpenAIChatTranslator,
    OpenAIRealtimeTranslator,
    OpenAIResponsesTranslator,
    type Program,
    type Translator,
} from "../src/index";

// The two examples on docs/ops/llm.text.md, in page order.
const runs: { source: Translator; target: Translator }[] = [
    { source: OpenAIChatTranslator, target: AnthropicTranslator },
    { source: AnthropicTranslator, target: OpenAIChatTranslator },
];

const read = (path: string) =>
    readFileSync(new URL(path, import.meta.url), "utf8");

// The docs print every body and program with JSON.stringify(_, null, 4).
const printed = (value: unknown) => JSON.stringify(value, null, 4);

type Example = {
    heading: string;
    blocks: string[];
};

function examplesOf(page: string): Example[] {
    const sections = read(`../docs/ops/${page}`).split(/^## (?=Example)/m);
    return sections.slice(1).map((section) => ({
        heading: section.slice(0, section.indexOf("\n")),
        blocks: [...section.matchAll(/```json\n(.*?)\n```/gs)].map(
            (block) => block[1]!,
        ),
    }));
}

const examples = examplesOf("llm.text.md");

test("docs/ops/llm.text.md has two examples of four json blocks", () => {
    expect(examples.map((example) => example.blocks.length)).toEqual([4, 4]);
});

for (const [index, { heading, blocks }] of examples.entries()) {
    test(`docs/ops/llm.text.md ${heading}: every json block matches the run`, () => {
        const { source, target } = runs[index]!;
        const [body, raised, lower, out] = blocks;

        const raisedProgram = source.fromBody(JSON.parse(body!));
        expect(printed(raisedProgram)).toBe(raised!);

        // No function returns the In body, so its key order is held to the
        // order in which the source translator writes the same body back.
        expect(printed(source.toBody(raisedProgram))).toBe(body!);

        // afterLower receives the program that the lower step of toBody returns.
        let lowerProgram: Program | undefined;
        const outBody = target.toBody(JSON.parse(raised!), {
            afterLower: (program) => {
                lowerProgram = program;
                return program;
            },
        });
        expect(printed(lowerProgram)).toBe(lower!);
        expect(printed(outBody)).toBe(out!);

        // Out is also what toWire writes from the Lower block, while no later
        // step of toBody changes the program.
        expect(printed(target.dialect.request.toWire(JSON.parse(lower!)))).toBe(
            out!,
        );
    });
}

test("docs/ops/llm.text.md shows the type of llm.text that src/core/ops.ts declares", () => {
    const source = read("../src/core/ops.ts");
    const role = /^export type Role = (.*);$/m.exec(source)?.[1];
    const declared = /^ {4}\| \{ (op: "llm\.text"; .*) \}$/m.exec(source)?.[1];
    expect(role).toBeDefined();
    expect(declared).toBeDefined();
    // The page writes the alias Role out, puts each param on its own line, and
    // writes an optional param with | null instead of ?.
    const params = declared!
        .replace("Role", role!)
        .split("; ")
        .map((param) => param.replace(/^(\w+)\?: (.*)$/, "$1: $2 | null"));
    const shown = /```ts\n(.*?)\n```/s.exec(read("../docs/ops/llm.text.md"));
    expect(shown?.[1]).toBe(
        ["{", ...params.map((param) => `    ${param};`), "}"].join("\n"),
    );
});

// The two examples on docs/ops/response.usage.md, in page order. Each In
// block is the usage object of a whole response body, so each run rebuilds
// the body around it.
const usageRuns: {
    source: Translator;
    target: Translator;
    body: (usage: unknown) => Record<string, unknown>;
    lowerUsageOp: string;
    out: "usage" | "usageMetadata";
}[] = [
    {
        source: AnthropicTranslator,
        target: OpenAIChatTranslator,
        body: (usage) => ({
            id: "msg_01",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-6",
            content: [{ type: "text", text: "hi there" }],
            stop_reason: "end_turn",
            usage,
        }),
        lowerUsageOp: "openai_chat.usage",
        out: "usage",
    },
    {
        source: GeminiTranslator,
        target: GeminiTranslator,
        body: (usage) => ({
            responseId: "resp_01",
            model: "gemini-2.5-pro",
            candidates: [
                {
                    content: { role: "model", parts: [{ text: "hi there" }] },
                    finishReason: "STOP",
                },
            ],
            usageMetadata: usage,
        }),
        lowerUsageOp: "gemini.usage",
        out: "usageMetadata",
    },
];

const usageExamples = examplesOf("response.usage.md");

test("docs/ops/response.usage.md has two examples of four json blocks", () => {
    expect(usageExamples.map((example) => example.blocks.length)).toEqual([
        4, 4,
    ]);
});

for (const [index, { heading, blocks }] of usageExamples.entries()) {
    test(`docs/ops/response.usage.md ${heading}: every json block matches the run`, () => {
        const { source, target, body, lowerUsageOp, out } = usageRuns[index]!;
        const [inUsage, raised, lower, outUsage] = blocks;

        const raisedProgram = source.fromResponse(body(JSON.parse(inUsage!)));
        expect(
            printed(raisedProgram.filter((op) => op.op === "response.usage")),
        ).toBe(raised!);

        // The Lower block is the usage op of the lowered program.
        const lowerProgram = target.dialect.response.lower(raisedProgram);
        expect(
            printed(lowerProgram.filter((op) => op.op === lowerUsageOp)),
        ).toBe(lower!);

        const outBody = target.toResponse(raisedProgram) as Record<
            string,
            unknown
        >;
        expect(printed(outBody[out])).toBe(outUsage!);
    });
}

test("docs/ops/response.usage.md shows the type of response.usage that src/core/ops.ts declares", () => {
    const source = read("../src/core/ops.ts");
    const block =
        /\| \{\n( {10}op: "response\.usage";\n(?: {10}\w+\?: number;\n)+) {6}\}/.exec(
            source,
        );
    const params = block?.[1]
        ?.trimEnd()
        .split("\n")
        .map((param) =>
            param
                .replace(/^ {10}/, "")
                .replace(/;$/, "")
                .replace(/^(\w+)\?: (.*)$/, "$1: $2 | null"),
        );
    expect(params).toBeDefined();
    const shown = /```ts\n(.*?)\n```/s.exec(
        read("../docs/ops/response.usage.md"),
    );
    expect(shown?.[1]).toBe(
        ["{", ...params!.map((param) => `    ${param};`), "}"].join("\n"),
    );
});

const streamOpPages: {
    page: string;
    op: string;
    runs: { source: Translator; target: Translator }[];
}[] = [
    {
        page: "response.start.md",
        op: "response.start",
        runs: [
            { source: AnthropicTranslator, target: OpenAIResponsesTranslator },
            { source: AnthropicTranslator, target: GeminiTranslator },
        ],
    },
    {
        page: "response.text_start.md",
        op: "response.text_start",
        runs: [
            { source: AnthropicTranslator, target: AnthropicTranslator },
            { source: AnthropicTranslator, target: OpenAIRealtimeTranslator },
        ],
    },
    {
        page: "response.block_stop.md",
        op: "response.block_stop",
        runs: [
            { source: AnthropicTranslator, target: AnthropicTranslator },
            { source: AnthropicTranslator, target: OpenAIResponsesTranslator },
        ],
    },
];

for (const { page, op, runs: opRuns } of streamOpPages) {
    const pageExamples = examplesOf(page);

    test(`docs/ops/${page} has two examples of four json blocks`, () => {
        expect(pageExamples.map((example) => example.blocks.length)).toEqual([
            4, 4,
        ]);
    });

    for (const [index, { heading, blocks }] of pageExamples.entries()) {
        test(`docs/ops/${page} ${heading}: every json block matches the run`, () => {
            const { source, target } = opRuns[index]!;
            const [wireIn, raised, lower, out] = blocks;

            const raisedProgram = source.fromStreamResponse(
                JSON.parse(wireIn!),
            );
            expect(printed(raisedProgram)).toBe(raised!);

            let lowerProgram: Program | undefined;
            const outEvents = target.toStreamResponses(JSON.parse(raised!), {
                afterLower: (program) => {
                    lowerProgram = program;
                    return program;
                },
            });
            expect(printed(lowerProgram)).toBe(lower!);
            expect(printed(outEvents)).toBe(out!);
        });
    }

    test(`docs/ops/${page} shows the type of ${op} that src/core/ops.ts declares`, () => {
        const source = read("../src/core/ops.ts");
        const escaped = op.replace(".", "\\.");
        const singleLine = new RegExp(
            `^ {4}\\| \\{ (op: "${escaped}".*?) \\}$`,
            "m",
        ).exec(source)?.[1];
        const multiLine = new RegExp(
            `\\| \\{\\n( {10}op: "${escaped}";\\n(?: {10}\\w+\\??: [^;]+;\\n)*) {6}\\}`,
        ).exec(source)?.[1];
        const params = singleLine
            ? singleLine
                  .split("; ")
                  .map((param) =>
                      param.replace(/^(\w+)\?: (.*)$/, "$1: $2 | null"),
                  )
            : multiLine
                  ?.trimEnd()
                  .split("\n")
                  .map((param) =>
                      param
                          .replace(/^ {10}/, "")
                          .replace(/;$/, "")
                          .replace(/^(\w+)\?: (.*)$/, "$1: $2 | null"),
                  );
        expect(params).toBeDefined();
        const shown = /```ts\n(.*?)\n```/s.exec(read(`../docs/ops/${page}`));
        expect(shown?.[1]).toBe(
            ["{", ...params!.map((param) => `    ${param};`), "}"].join("\n"),
        );
    });
}
