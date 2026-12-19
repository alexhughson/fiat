import type { Program } from "./ops.js";
import {
    type LowerOptions,
    lowerStreamResponseToWire,
    lowerStreamResponsesToWire,
    lowerToWire,
    type RaiseOptions,
    raiseFromWire,
    raiseStreamResponseFromWire,
} from "./pipeline.js";
import type { Dialect } from "./registry.js";
import type { Rule } from "./rewrite.js";

export class Translator {
    readonly name: string;
    readonly rules: readonly Rule[];

    constructor(
        readonly dialect: Dialect,
        rules?: readonly Rule[],
    ) {
        this.name = dialect.name;
        this.rules = Object.freeze([...(rules ?? dialect.rules ?? [])]);
    }

    withRules(edit: (rules: readonly Rule[]) => Rule[]): Translator {
        return new Translator(this.dialect, edit([...this.rules]));
    }

    fromBody(body: unknown, opts?: RaiseOptions): Program {
        return raiseFromWire("request", this, body, opts);
    }

    toBody(program: Program, opts?: LowerOptions): unknown {
        return lowerToWire("request", this, program, opts);
    }

    fromResponse(response: unknown, opts?: RaiseOptions): Program {
        return raiseFromWire("response", this, response, opts);
    }

    toResponse(program: Program, opts?: LowerOptions): unknown {
        return lowerToWire("response", this, program, opts);
    }

    fromStreamResponse(response: unknown, opts?: RaiseOptions): Program {
        return raiseStreamResponseFromWire(this, response, opts);
    }

    toStreamResponse(program: Program, opts?: LowerOptions): unknown {
        return lowerStreamResponseToWire(this, program, opts);
    }

    toStreamResponses(program: Program, opts?: LowerOptions): unknown[] {
        return lowerStreamResponsesToWire(this, program, opts);
    }
}

export function makeTranslator(dialect: Dialect): Translator {
    return new Translator(dialect);
}
