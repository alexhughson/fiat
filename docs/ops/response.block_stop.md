# response.block_stop

```ts
{
    op: "response.block_stop";
    index: number | null;
}
```

## Example 1: Anthropic `content_block_stop` round-trip

An Anthropic Messages `content_block_stop` event lowered back to Anthropic's Messages API.

**In**

```json
{
    "type": "content_block_stop",
    "index": 0
}
```

**Raised**

```json
[
    {
        "op": "response.block_stop",
        "index": 0
    }
]
```

**Lower**

```json
[
    {
        "op": "anthropic_messages.stream_event",
        "event": {
            "type": "content_block_stop",
            "index": 0
        },
        "appliesTo": "response"
    }
]
```

**Out**

```json
[
    {
        "type": "content_block_stop",
        "index": 0
    }
]
```

Anthropic requires a numeric `index` on `content_block_stop`. Lowering a `response.block_stop` op without `index` throws a `LintError`.

## Example 2: Anthropic `content_block_stop` lowered to OpenAI's Responses API

An Anthropic Messages `content_block_stop` event lowered to OpenAI's Responses endpoint.

**In**

```json
{
    "type": "content_block_stop",
    "index": 0
}
```

**Raised**

```json
[
    {
        "op": "response.block_stop",
        "index": 0
    }
]
```

**Lower**

```json
[]
```

**Out**

```json
[]
```

OpenAI's Responses and Realtime endpoints require the completed part or item payload on `response.content_part.done` and `response.output_item.done`. Their stream lowerings drop `response.block_stop` with a warning. OpenAI's Chat Completions endpoint and Gemini have no content-block-stop event. Their stream lowerings also drop `response.block_stop` with a warning.
